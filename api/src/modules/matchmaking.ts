/**
 * Matchmaking additions on top of discovery: profile-ID lookup, discovery sections, saved
 * searches, "who viewed my profile" and photo access requests (migration 0009).
 *
 * Every list here starts from `eligibleProfilesFor` (mutual eligibility, privacy, blocks,
 * moderation), so nothing reaches a member that discovery would not already show them.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";

import { route } from "../app.js";
import { privacyOf } from "../candidates/profiles.js";
import { audit } from "../core/audit.js";
import { AppError, notFound, ValidationError, type FieldErrors } from "../core/errors.js";
import { pageOf } from "../core/pagination.js";
import { hit } from "../core/rateLimit.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, transaction } from "../db/pool.js";
import { cardsAt, cardsWithFlags, loadCardRows, memberCard, Relations } from "../matchmaking/cards.js";
import { explain } from "../matchmaking/compatibility.js";
import { blockedIds, eligibleProfilesFor, ensureCanDiscover, subjectById, type Subject } from "../matchmaking/eligibility.js";
import { excludedIds } from "../matchmaking/recommendations.js";
import { notify } from "../notifications/notify.js";
import { checkSearchFilters } from "../subscriptions/entitlements.js";
import { me, pageList, searchParams, sortParam, sortProfiles, targetBody, visibleTarget } from "./discovery.js";

const DAY = 86_400_000;

// ------------------------------------------------------------------ sections

/** Lists of profiles that match what the viewer chose for one part of their preferences. */
const BY_PREFERENCE = {
  education: ["education_levels"],
  work: ["employer_types"],
  location: ["states", "countries"],
  star: ["nakshatras"],
} as const;
type PreferenceSection = keyof typeof BY_PREFERENCE;

export const SECTIONS = [
  "mutual", "looking_for_me", "new", "recently_joined", "recently_updated", "with_photo", "nearby", "abroad",
  ...(Object.keys(BY_PREFERENCE) as PreferenceSection[]),
] as const;
type Section = (typeof SECTIONS)[number];

const fits = (e: ReturnType<typeof explain>) => e.criteria.every((c) => c.status !== "no_match");

/** The viewer's own card with everything shown, to check it against other members' preferences. */
async function ownCard(viewer: Subject): Promise<Record<string, unknown>> {
  return memberCard((await loadCardRows(pool, [viewer.id], "en")).get(viewer.id)!, "after_mutual");
}

/**
 * Mutual matches: the profile fits the viewer's own preferences (as far as the viewer can see it)
 * and the viewer fits theirs. "Not specified" and "not shared" never count against anyone.
 */
async function mutualMatches(viewer: Subject, profiles: Subject[]): Promise<Subject[]> {
  if (!profiles.length) return [];
  const prefs = viewer.prefs;
  const cards = await cardsWithFlags(viewer.id, profiles.map((p) => p.id), "en");
  const myCard = await ownCard(viewer);
  return profiles.filter((p, i) => {
    const mine = explain(prefs, cards[i]!);
    const theirs = explain(p.prefs, myCard);
    return mine.considered > 0 && fits(mine) && fits(theirs);
  });
}

async function sectionProfiles(viewer: Subject, section: Section): Promise<Subject[]> {
  const all = await eligibleProfilesFor(viewer);
  const now = Date.now();
  if (section === "recently_joined") {
    return all.filter((p) => p.approved_at && now - p.approved_at.getTime() <= 30 * DAY);
  }
  if (section === "recently_updated") {
    return sortProfiles(
      all.filter((p) => now - p.updated_at.getTime() <= 30 * DAY),
      "recently_updated",
    );
  }
  if (section === "new") {
    const seen = await excludedIds(viewer.id);
    return all.filter((p) => p.approved_at && now - p.approved_at.getTime() <= 7 * DAY && !seen.has(p.id));
  }
  if (section === "mutual") return mutualMatches(viewer, all);
  if (section === "looking_for_me") {
    // Members whose own preferences the viewer fits, whatever the viewer asked for.
    const myCard = await ownCard(viewer);
    return all.filter((p) => {
      const theirs = explain(p.prefs, myCard);
      return theirs.matched > 0 && fits(theirs);
    });
  }
  if (section === "abroad") {
    const india = (await one<{ id: string }>(pool, "SELECT id FROM countries WHERE iso2 = 'IN'"))?.id;
    return all.filter((p) => p.current_country_id && p.current_country_id !== india);
  }
  if (section === "nearby") {
    // The same state, or the same country for members who gave no state.
    if (viewer.current_state_id) return all.filter((p) => p.current_state_id === viewer.current_state_id);
    return viewer.current_country_id ? all.filter((p) => p.current_country_id === viewer.current_country_id) : [];
  }
  if (!all.length) return [];
  const cards = await cardsWithFlags(viewer.id, all.map((p) => p.id), "en");
  // Only photos this viewer may see count.
  if (section === "with_photo") return all.filter((_, i) => Boolean(cards[i]!.primary_photo_id));
  const keys = BY_PREFERENCE[section] as readonly string[];
  return all.filter((_, i) => {
    const relevant = explain(viewer.prefs, cards[i]!).criteria.filter((c) => keys.includes(c.key === "country" ? "countries" : c.key));
    return relevant.some((c) => c.status === "match") && relevant.every((c) => c.status !== "no_match");
  });
}

// ------------------------------------------------------------------ saved searches

const SAVED_SEARCH_MAX = 10;
const SAVED_KEYS = [
  "age_min", "age_max", "height_min", "height_max", "religion", "community", "sub_community", "mother_tongue", "nakshatra", "rashi",
  "country", "state", "district", "city", "native", "work_country", "marital_status", "education_level", "employer_type", "diet", "smoking",
  "drinking", "willing_to_relocate", "annual_income", "physical_status", "dosham", "q", "sort",
];

interface SavedSearchRow {
  id: string;
  name: string;
  params: Record<string, string>;
  notify: boolean;
  last_checked_at: Date;
  created_at: Date;
  updated_at: Date;
}

/** Keep only known, non-empty parameters as strings, then validate them like a live search. */
function cleanParams(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ValidationError({ params: ["Give the search filters as an object."] });
  const out: Record<string, string> = {};
  for (const key of SAVED_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" && typeof value !== "number") throw new ValidationError({ [key]: ["Not a valid string."] });
    out[key] = String(value);
  }
  searchParams(out);
  sortParam(out.sort);
  return out;
}

function savedSearchBody(body: unknown, partial: boolean): { name?: string; params?: Record<string, string>; notify?: boolean } {
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const errors: FieldErrors = {};
  const out: { name?: string; params?: Record<string, string>; notify?: boolean } = {};
  if ("name" in input) {
    if (typeof input.name !== "string" || !input.name.trim()) errors.name = ["This field may not be blank."];
    else if (input.name.trim().length > 80) errors.name = ["Ensure this field has no more than 80 characters."];
    else out.name = input.name.trim();
  } else if (!partial) errors.name = ["This field is required."];
  if ("notify" in input) {
    if (typeof input.notify !== "boolean") errors.notify = ["Must be a valid boolean."];
    else out.notify = input.notify;
  }
  if ("params" in input) {
    try {
      out.params = cleanParams(input.params);
    } catch (error) {
      if (error instanceof ValidationError) Object.assign(errors, error.fields);
      else throw error;
    }
  } else if (!partial) out.params = {};
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

const savedSearchOut = (r: SavedSearchRow) => ({
  id: r.id,
  name: r.name,
  params: r.params,
  notify: r.notify,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

async function savedSearchOf(viewer: Subject, id: string): Promise<SavedSearchRow> {
  if (!isUuid(id)) throw notFound();
  const row = await one<SavedSearchRow>(pool, "SELECT * FROM saved_searches WHERE id = $1 AND profile_id = $2", [id, viewer.id]);
  if (!row) throw notFound();
  return row;
}

/**
 * Daily job: tell members with alerts on how many new profiles now match a saved search. Only
 * profiles approved since the last check count, so nobody hears about the same profile twice.
 */
export async function notifySavedSearches(limit = 500): Promise<number> {
  const rows = await query<SavedSearchRow & { profile_id: string; owner_user_id: string }>(
    pool,
    `SELECT s.*, p.owner_user_id FROM saved_searches s
       JOIN candidate_profiles p ON p.id = s.profile_id JOIN users u ON u.id = p.owner_user_id
      WHERE s.notify AND p.status = 'approved' AND u.status = 'active' AND s.last_checked_at < now() - interval '20 hours'
      ORDER BY s.last_checked_at LIMIT $1`,
    [limit],
  );
  let sent = 0;
  for (const row of rows) {
    const checkedAt = new Date();
    const viewer = await subjectById(row.profile_id);
    let count = 0;
    try {
      if (viewer) {
        const { extra } = searchParams(row.params);
        const since = row.last_checked_at;
        count = (
          await eligibleProfilesFor(viewer, (sql) => {
            extra(sql);
            sql.and(`p.approved_at > ${sql.param(since)}`);
          })
        ).length;
      }
    } catch (error) {
      // A search that no longer validates or a viewer who cannot discover simply gets no alert.
      if (!(error instanceof AppError)) throw error;
    }
    await transaction(async (db) => {
      await db.query("UPDATE saved_searches SET last_checked_at = $2 WHERE id = $1", [row.id, checkedAt]);
      if (count > 0) {
        await notify(db, row.owner_user_id, "saved_search.matches", "saved_search.matches.title", "saved_search.matches.body", {
          params: { name: row.name, count },
          data: { path: `/candidate/search?saved=${row.id}`, saved_search_id: row.id },
          dedupeKey: `saved_search:${row.id}:${checkedAt.toISOString().slice(0, 10)}`,
        });
        sent += 1;
      }
    });
  }
  return sent;
}

// ------------------------------------------------------------------ photo requests

interface PhotoRequestRow {
  id: string;
  owner_profile_id: string;
  requester_profile_id: string;
  status: string;
  created_at: Date;
  decided_at: Date | null;
}

async function photoRequestRows(viewer: Subject, rows: PhotoRequestRow[], box: "received" | "sent", lang: "en" | "ml") {
  const others = rows.map((r) => (box === "received" ? r.requester_profile_id : r.owner_profile_id));
  const rel = await Relations.load(viewer.id, others);
  const cards = await cardsAt(others.map((id) => ({ id, level: rel.level(id), photo: rel.photo(id) })), lang);
  return rows.map((r, i) => ({ id: r.id, status: r.status, created_at: r.created_at, decided_at: r.decided_at, profile: cards[i] }));
}

const PHOTO_ACTIONS: Record<string, { side: "owner" | "requester"; from: string[]; to: string }> = {
  approve: { side: "owner", from: ["pending", "declined"], to: "approved" },
  decline: { side: "owner", from: ["pending"], to: "declined" },
  revoke: { side: "owner", from: ["approved"], to: "revoked" },
  cancel: { side: "requester", from: ["pending"], to: "cancelled" },
};

// ------------------------------------------------------------------ routes

export function registerMatchmaking(app: FastifyInstance): void {
  // Find one profile by its profile ID (as printed on cards). Unknown and not visible look the same.
  route(app, "GET", "candidate/profiles/by-code/", "required", async (request) => {
    const viewer = await me(request);
    await ensureCanDiscover(viewer);
    await hit(`profile_code:${viewer.id}`, 30, 3600, { message: "Too many profile ID lookups. Try again later.", code: "rate_limited" });
    const code = String((request.query as Record<string, string | undefined>).code ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,16}$/.test(code)) throw new ValidationError({ code: ["Enter a valid profile ID."] });
    const row = await one<{ id: string }>(pool, "SELECT id FROM candidate_profiles WHERE upper(profile_code) = $1", [code]);
    if (!row) throw notFound();
    const target = await visibleTarget(viewer, row.id);
    const [card] = await cardsWithFlags(viewer.id, [target], request.lang);
    return { data: card };
  });

  route(app, "GET", "candidate/discover/:section/", "required", async (request) => {
    const { section } = request.params as { section: string };
    if (!(SECTIONS as readonly string[]).includes(section)) throw notFound();
    const viewer = await me(request);
    pageOf(request);
    const profiles = await sectionProfiles(viewer, section as Section);
    return pageList(request, profiles, (page) => cardsWithFlags(viewer.id, page.map((p) => p.id), request.lang));
  });

  // ---------------------------------------------------------------- saved searches

  route(app, "GET", "candidate/saved-searches/", "required", async (request) => {
    const viewer = await me(request);
    const rows = await query<SavedSearchRow>(pool, "SELECT * FROM saved_searches WHERE profile_id = $1 ORDER BY created_at DESC, id", [viewer.id]);
    return { data: rows.map(savedSearchOut) };
  });

  route(app, "POST", "candidate/saved-searches/", "required", async (request) => {
    const viewer = await me(request);
    const body = savedSearchBody(request.body, false);
    await checkSearchFilters(viewer.owner_user_id, searchParams(body.params!).params);
    const used = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM saved_searches WHERE profile_id = $1", [viewer.id]))!.n;
    if (used >= SAVED_SEARCH_MAX) {
      throw new AppError(`You can keep up to ${SAVED_SEARCH_MAX} saved searches. Delete one to save another.`, "saved_search_limit", 409);
    }
    const row = await one<SavedSearchRow>(
      pool,
      "INSERT INTO saved_searches (id, profile_id, name, params, notify) VALUES ($1, $2, $3, $4, $5) RETURNING *",
      [randomUUID(), viewer.id, body.name, JSON.stringify(body.params), body.notify ?? false],
    );
    return { data: savedSearchOut(row!), status: 201 };
  });

  route(app, "PATCH", "candidate/saved-searches/:id/", "required", async (request) => {
    const viewer = await me(request);
    const existing = await savedSearchOf(viewer, (request.params as { id: string }).id);
    const body = savedSearchBody(request.body, true);
    if (body.params) await checkSearchFilters(viewer.owner_user_id, searchParams(body.params).params);
    const row = await one<SavedSearchRow>(
      pool,
      `UPDATE saved_searches SET name = $2, params = $3, notify = $4, updated_at = now(),
         last_checked_at = CASE WHEN $5 THEN now() ELSE last_checked_at END
       WHERE id = $1 RETURNING *`,
      [
        existing.id,
        body.name ?? existing.name,
        JSON.stringify(body.params ?? existing.params),
        body.notify ?? existing.notify,
        // Turning alerts on (or changing the filters) starts counting from now.
        (body.notify === true && !existing.notify) || body.params !== undefined,
      ],
    );
    return { data: savedSearchOut(row!) };
  });

  route(app, "DELETE", "candidate/saved-searches/:id/", "required", async (request) => {
    const viewer = await me(request);
    const existing = await savedSearchOf(viewer, (request.params as { id: string }).id);
    await pool.query("DELETE FROM saved_searches WHERE id = $1", [existing.id]);
    return { data: null };
  });

  // ---------------------------------------------------------------- who viewed my profile

  route(app, "GET", "candidate/profile-views/", "required", async (request) => {
    const viewer = await me(request);
    await ensureCanDiscover(viewer);
    pageOf(request);
    const mine = await privacyOf(pool, viewer.id);
    if (!mine.show_profile_visits) {
      throw new AppError("Turn on \"Show my visits\" in privacy settings to see who viewed your profile.", "profile_visits_hidden", 409);
    }
    // Only visitors who share their own visits, within the last 90 days.
    const rows = await query<{ viewer_id: string; last_viewed_at: Date }>(
      pool,
      `SELECT v.viewer_id, v.last_viewed_at FROM recently_viewed_profiles v
         JOIN profile_privacy_settings s ON s.profile_id = v.viewer_id
        WHERE v.profile_id = $1 AND s.show_profile_visits AND v.last_viewed_at > now() - interval '90 days'
        ORDER BY v.last_viewed_at DESC LIMIT 500`,
      [viewer.id],
    );
    const seen = new Map(rows.map((r) => [r.viewer_id, r.last_viewed_at]));
    const ids = [...seen.keys()];
    const visible = new Set((await eligibleProfilesFor(viewer, (sql) => sql.and(`p.id = ANY(${sql.param(ids)}::uuid[])`))).map((p) => p.id));
    const ordered = ids.filter((id) => visible.has(id));
    return pageList(request, ordered, async (page) => {
      const cards = await cardsWithFlags(viewer.id, page, request.lang);
      return cards.map((card, i) => ({ ...card, viewed_at: seen.get(page[i]!) }));
    });
  });

  // ---------------------------------------------------------------- photo requests

  route(app, "GET", "candidate/photo-requests/", "required", async (request) => {
    const viewer = await me(request);
    const box = (request.query as Record<string, string | undefined>).box === "sent" ? "sent" : "received";
    const blocked = [...(await blockedIds(viewer.id))];
    const where =
      box === "received"
        ? "owner_profile_id = $1 AND NOT (requester_profile_id = ANY($2::uuid[]))"
        : "requester_profile_id = $1 AND NOT (owner_profile_id = ANY($2::uuid[]))";
    const rows = await query<PhotoRequestRow>(
      pool,
      `SELECT id, owner_profile_id, requester_profile_id, status, created_at, decided_at FROM photo_access_requests
        WHERE ${where} AND status IN ('pending', 'approved', 'declined') ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 200`,
      [viewer.id, blocked],
    );
    return { data: await photoRequestRows(viewer, rows, box, request.lang) };
  });

  route(app, "POST", "candidate/photo-requests/", "required", async (request) => {
    const viewer = await me(request);
    await ensureCanDiscover(viewer);
    const body = targetBody(request.body);
    const target = await visibleTarget(viewer, body.profile_id);
    const [card] = await cardsWithFlags(viewer.id, [target], request.lang);
    if (!card!.photos_hidden) throw new AppError("You can already see this member's photos.", "photos_visible", 409);
    const existing = await one<PhotoRequestRow>(pool, "SELECT * FROM photo_access_requests WHERE owner_profile_id = $1 AND requester_profile_id = $2", [
      target,
      viewer.id,
    ]);
    if (existing && existing.status !== "revoked") {
      if (existing.status === "declined") throw new AppError("This member chose not to share their photos.", "photo_request_declined", 409);
      throw new AppError("You have already asked to see these photos.", "photo_request_exists", 409);
    }
    if (existing?.status === "revoked") throw new AppError("This member chose not to share their photos.", "photo_request_declined", 409);
    await hit(`photo_request:${viewer.id}`, 20, 86_400, { message: "You have sent many photo requests today. Try again tomorrow.", code: "photo_request_limit" });
    const id = randomUUID();
    const owner = await one<{ owner_user_id: string }>(pool, "SELECT owner_user_id FROM candidate_profiles WHERE id = $1", [target]);
    const name = (await one<{ display_name: string }>(pool, "SELECT display_name FROM candidate_profiles WHERE id = $1", [viewer.id]))!.display_name;
    await transaction(async (db) => {
      await db.query("INSERT INTO photo_access_requests (id, owner_profile_id, requester_profile_id, status) VALUES ($1, $2, $3, 'pending')", [id, target, viewer.id]);
      if (owner?.owner_user_id) {
        await notify(db, owner.owner_user_id, "photo_request.received", "photo_request.received.title", "photo_request.received.body", {
          params: { name },
          data: { path: "/candidate/privacy#photo-requests", photo_request_id: id },
          dedupeKey: `photo_request:${id}`,
        });
      }
    });
    const row = (await one<PhotoRequestRow>(pool, "SELECT * FROM photo_access_requests WHERE id = $1", [id]))!;
    return { data: (await photoRequestRows(viewer, [row], "sent", request.lang))[0], status: 201 };
  });

  route(app, "POST", "candidate/photo-requests/:id/:action/", "required", async (request) => {
    const { id, action } = request.params as { id: string; action: string };
    const rule = Object.prototype.hasOwnProperty.call(PHOTO_ACTIONS, action) ? PHOTO_ACTIONS[action] : undefined;
    if (!rule || !isUuid(id)) throw notFound();
    const viewer = await me(request);
    const column = rule.side === "owner" ? "owner_profile_id" : "requester_profile_id";
    const result = await transaction(async (db) => {
      const row = await one<PhotoRequestRow>(db, `SELECT * FROM photo_access_requests WHERE id = $1 AND ${column} = $2 FOR UPDATE`, [id, viewer.id]);
      if (!row) throw notFound();
      if (!rule.from.includes(row.status)) throw new AppError("This request can no longer be changed.", "photo_request_state", 409);
      if (rule.to === "cancelled") {
        await db.query("DELETE FROM photo_access_requests WHERE id = $1", [id]);
        return null;
      }
      const updated = (await one<PhotoRequestRow>(
        db,
        "UPDATE photo_access_requests SET status = $2, decided_at = now(), updated_at = now() WHERE id = $1 RETURNING *",
        [id, rule.to],
      ))!;
      await audit(
        db,
        `photo_access.${rule.to}`,
        { actorId: request.user!.id, actorRole: "candidate", targetType: "candidates.candidateprofile", targetId: row.requester_profile_id, before: { status: row.status }, after: { status: rule.to } },
        request,
      );
      if (rule.to === "approved") {
        const requester = await one<{ owner_user_id: string }>(db, "SELECT owner_user_id FROM candidate_profiles WHERE id = $1", [row.requester_profile_id]);
        const name = (await one<{ display_name: string }>(db, "SELECT display_name FROM candidate_profiles WHERE id = $1", [viewer.id]))!.display_name;
        if (requester?.owner_user_id) {
          await notify(db, requester.owner_user_id, "photo_request.approved", "photo_request.approved.title", "photo_request.approved.body", {
            params: { name },
            data: { path: `/candidate/profiles/${viewer.id}`, profile_id: viewer.id },
            dedupeKey: `photo_request_approved:${id}:${Date.now()}`,
          });
        }
      }
      return updated;
    });
    if (!result) return { data: null };
    return { data: (await photoRequestRows(viewer, [result], rule.side === "owner" ? "received" : "sent", request.lang))[0] };
  });
}

