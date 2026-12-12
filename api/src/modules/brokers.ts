/**
 * Broker workspace API (/api/v1/brokers/...) and the candidate's side of every broker link
 * (/api/v1/candidate/brokers/...). Port of backend/brokers/views.py and candidate_views.py.
 *
 * Account routes (profile, application) need only the broker_owner role. Every route that
 * touches clients or other members calls brokers/access `authorize()` (approved broker + client
 * owned by this broker + active link + unrevoked scope), re-read on every request. There are
 * deliberately no routes to accept or decline interests, read conversations, change a
 * candidate's privacy, consent, credentials or verification, or approve a profile.
 * Plan checkout and cancellation come with the billing port.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import { DELEGATE_EDITABLE_SECTIONS, FIELD_TO_SECTION, type ProfileField } from "../candidates/fields.js";
import { getOrCreateProfile, profileById, profileData, updateProfile, validateProfileChanges } from "../candidates/profiles.js";
import { AppError, forbidden, notFound, ValidationError } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { choice, isUuid, parse, parsePartial, pkList, string, stringList } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { CHANNELS } from "../guardians/services.js";
import { loadCardRows, memberCard, Relations } from "../matchmaking/cards.js";
import { eligibleProfilesFor, ensureCanDiscover, isEligible, subjectById } from "../matchmaking/eligibility.js";
import { expireStaleInterests, type InterestRow } from "../matchmaking/interests.js";
import { notify } from "../notifications/notify.js";
import { effectivePlan, type Plan } from "../subscriptions/entitlements.js";
import { currentSubscriptionData, planData } from "../subscriptions/data.js";
import {
  authorize,
  BROKER_SCOPES,
  brokerActiveScopes,
  CLIENT_SELECT,
  requireApprovedBroker,
  requireBrokerAccount,
  type BrokerDelegation,
  type BrokerPermission,
  type BrokerProfileRow,
  type BrokerScope,
  type Client,
} from "../brokers/access.js";
import {
  acceptInvitation,
  BROKER_INVITATION_COLUMNS,
  brokerName,
  brokerProfileOf,
  createInvitation,
  declineInvitation,
  decideSuggestion,
  endRelationship,
  expireInvitations,
  invitationsForCandidate,
  recordActivity,
  recordProfileViews,
  removeSuggestion,
  REPORT_REASONS,
  reportBroker,
  resendInvitation,
  resolveInvitation,
  revokeInvitation,
  revokeScope,
  saveSuggestion,
  setPermissions,
  shareSuggestion,
  submitApplication,
  submitInterest,
  throttle,
  updateBrokerProfile,
  usage,
  type BrokerInvitationRow,
} from "../brokers/services.js";
import { pageList, searchParams, sortParam, sortProfiles, targetBody } from "./discovery.js";
import { grantsBody, tokenBody } from "./family.js";

// ------------------------------------------------------------------ data shapes

export async function brokerProfileData(bp: BrokerProfileRow) {
  const user = (await one<{ full_name: string; phone: string; email: string; phone_verified_at: Date | null; email_verified_at: Date | null }>(
    pool,
    "SELECT full_name, phone, email, phone_verified_at, email_verified_at FROM users WHERE id = $1",
    [bp.user_id],
  ))!;
  const languages = await query(
    pool,
    "SELECT l.id, l.code, l.name_en, l.name_ml FROM broker_profiles_languages bl JOIN languages l ON l.id = bl.language_id WHERE bl.brokerprofile_id = $1 ORDER BY l.name_en, l.id",
    [bp.id],
  );
  return {
    id: bp.id,
    full_name: user.full_name,
    business_name: bp.business_name,
    service_areas: bp.service_areas,
    languages,
    office_address: bp.office_address,
    about: bp.about,
    phone: user.phone, // the broker's own contact
    email: user.email,
    phone_verified: Boolean(user.phone_verified_at),
    email_verified: Boolean(user.email_verified_at),
    status: bp.status,
    submitted_at: bp.submitted_at,
    decided_at: bp.decided_at,
    decision_reason: ["rejected", "suspended", "deactivated"].includes(bp.status) ? bp.decision_reason : "",
    created_at: bp.created_at,
  };
}

/** What a candidate sees about a broker who invited them or is linked to them. */
async function brokerPublic(userId: string) {
  const row = (await one<{ full_name: string; business_name: string | null; service_areas: string[] | null; status: string | null }>(
    pool,
    "SELECT u.full_name, bp.business_name, bp.service_areas, bp.status FROM users u LEFT JOIN broker_profiles bp ON bp.user_id = u.id WHERE u.id = $1",
    [userId],
  ))!;
  return { id: userId, full_name: row.full_name, business_name: row.business_name ?? "", service_areas: row.service_areas ?? [], status: row.status ?? "pending" };
}

const invitationForBroker = (inv: BrokerInvitationRow) => ({
  id: inv.id,
  client_label: inv.client_label,
  channel: inv.channel,
  contact_masked: inv.contact_masked,
  message: inv.message,
  status: inv.status,
  created_at: inv.created_at,
  expires_at: inv.expires_at,
  last_sent_at: inv.last_sent_at,
  resend_count: inv.resend_count,
  responded_at: inv.responded_at,
});

async function invitationForCandidate(inv: BrokerInvitationRow) {
  return { id: inv.id, broker: await brokerPublic(inv.broker_id), message: inv.message, channel: inv.channel, created_at: inv.created_at, expires_at: inv.expires_at };
}

const permissionRow = (p: BrokerPermission) => ({ scope: p.scope, fields: p.fields, granted_at: p.granted_at, revoked_at: p.revoked_at });

async function clientForBroker(client: Client, contact = false) {
  const active = client.status === "active";
  const data: Record<string, unknown> = {
    id: client.id,
    client_label: client.client_label,
    status: client.status,
    linked_at: client.linked_at,
    ended_at: client.ended_at,
    candidate: { display_name: client.display_name, profile_code: client.profile_code, profile_status: client.profile_status, completeness: client.completeness_pct },
    scopes: active ? [...(await brokerActiveScopes(pool, client.id)).values()].map(permissionRow) : [],
  };
  if (contact && active && client.owner_user_id) {
    const owner = (await one<{ phone: string; email: string }>(pool, "SELECT phone, email FROM users WHERE id = $1", [client.owner_user_id]))!;
    data.contact = { phone: owner.phone, email: owner.email };
  }
  return data;
}

export async function clientForCandidate(client: Client) {
  return {
    id: client.id,
    broker: await brokerPublic(client.broker_id),
    status: client.status,
    linked_at: client.linked_at,
    ended_at: client.ended_at,
    scopes: [...(await brokerActiveScopes(pool, client.id)).values()].map(permissionRow),
  };
}

/** Members as seen through a broker's client: the client's relationship level, never wider, and no photos. */
async function brokerCards(viewerProfileId: string, ids: string[], lang: Language) {
  if (!ids.length) return [];
  const rel = await Relations.load(viewerProfileId, ids);
  const cards = await loadCardRows(pool, ids, lang);
  return ids.map((id) => memberCard(cards.get(id)!, rel.level(id), { primary_photo_id: null, photo_ids: [], photos_hidden: false }));
}

interface SuggestionRow {
  id: string;
  status: string;
  note: string;
  broker_id: string;
  candidate_profile_id: string;
  suggested_profile_id: string;
  shared_at: Date | null;
  decided_at: Date | null;
  created_at: Date;
}

const SUGGESTION_SELECT = "SELECT id, status, note, broker_id, candidate_profile_id, suggested_profile_id, shared_at, decided_at, created_at FROM broker_match_suggestions";

async function suggestionsForBroker(profileId: string, rows: SuggestionRow[], lang: Language) {
  const cards = await brokerCards(profileId, rows.map((r) => r.suggested_profile_id), lang);
  return rows.map((s, i) => ({ id: s.id, status: s.status, note: s.note, profile: cards[i], shared_at: s.shared_at, decided_at: s.decided_at, created_at: s.created_at }));
}

async function suggestionsForCandidate(profileId: string, rows: SuggestionRow[], lang: Language) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.suggested_profile_id);
  const rel = await Relations.load(profileId, ids);
  const cards = await loadCardRows(pool, ids, lang);
  const out = [];
  for (const s of rows) {
    out.push({
      id: s.id,
      status: s.status,
      note: s.note,
      broker: await brokerPublic(s.broker_id),
      profile: memberCard(cards.get(s.suggested_profile_id)!, rel.level(s.suggested_profile_id)),
      shared_at: s.shared_at,
      decided_at: s.decided_at,
    });
  }
  return out;
}

/** Interest status for a broker with view_interest_status: metadata only, no conversation or contact. */
async function interestStatusRows(profileId: string, rows: InterestRow[], lang: Language) {
  const others = rows.map((i) => (i.from_profile_id === profileId ? i.to_profile_id : i.from_profile_id));
  const cards = await brokerCards(profileId, others, lang);
  return rows.map((i, n) => {
    const outgoing = i.from_profile_id === profileId;
    return {
      id: i.id,
      direction: outgoing ? "sent" : "received",
      status: i.status,
      source: i.source,
      submitted_by_broker: outgoing && i.source === "broker_submitted",
      profile: cards[n],
      sent_at: i.sent_at,
      responded_at: i.responded_at,
      expires_at: i.expires_at,
    };
  });
}

// ------------------------------------------------------------------ helpers

const clientParam = (request: FastifyRequest) => (request.params as { clientId: string }).clientId;
const queryParam = (request: FastifyRequest, key: string) => (request.query as Record<string, string | undefined>)[key];

async function requirePlan(userId: string): Promise<Plan> {
  const plan = await effectivePlan(userId, "broker");
  if (!plan) throw forbidden("Choose a plan to use this feature.", "subscription_required");
  return plan;
}

/** A member the broker may look at for this client: mutually eligible with the client. */
async function target(d: BrokerDelegation, profileId: unknown): Promise<string> {
  if (!isUuid(profileId)) throw notFound();
  const id = profileId.toLowerCase();
  if (id === d.profileId || !(await one(pool, "SELECT 1 FROM candidate_profiles WHERE id = $1", [id]))) throw notFound();
  if (!(await isEligible((await subjectById(d.profileId))!, id))) throw notFound();
  return id;
}

async function reloadClient(id: string): Promise<Client> {
  return (await one<Client>(pool, `${CLIENT_SELECT} WHERE c.id = $1`, [id]))!;
}

async function ownInvitation(request: FastifyRequest): Promise<BrokerInvitationRow> {
  await requireApprovedBroker(request.user);
  const { invitationId } = request.params as { invitationId: string };
  if (!isUuid(invitationId)) throw notFound();
  const inv = await one<BrokerInvitationRow>(pool, `SELECT ${BROKER_INVITATION_COLUMNS} FROM broker_invitations WHERE id = $1 AND broker_id = $2`, [invitationId, request.user!.id]);
  if (!inv) throw notFound();
  return inv;
}

const deliveryMessage = (inv: BrokerInvitationRow, sent: string) =>
  inv.delivered === false ? "The invitation was saved, but the message could not be sent right now. The candidate can still see it after signing in, or you can resend it later." : sent;

async function ownSuggestion(d: BrokerDelegation, request: FastifyRequest): Promise<string> {
  const { suggestionId } = request.params as { suggestionId: string };
  if (!isUuid(suggestionId)) throw notFound();
  const row = await one<{ id: string }>(pool, "SELECT id FROM broker_match_suggestions WHERE id = $1 AND client_id = $2 AND broker_id = $3", [suggestionId, d.client.id, request.user!.id]);
  if (!row) throw notFound();
  return row.id;
}

async function suggestionForBrokerById(d: BrokerDelegation, id: string, lang: Language) {
  return (await suggestionsForBroker(d.profileId, [(await one<SuggestionRow>(pool, `${SUGGESTION_SELECT} WHERE id = $1`, [id]))!], lang))[0];
}

async function ownClient(request: FastifyRequest): Promise<Client> {
  const user = requireRole(request.user, "candidate");
  const profile = await getOrCreateProfile(user.id, request.lang);
  const id = clientParam(request);
  if (!isUuid(id)) throw notFound();
  const client = await one<Client>(pool, `${CLIENT_SELECT} WHERE c.id = $1 AND c.candidate_profile_id = $2`, [id, profile.id]);
  if (!client) throw notFound();
  return client;
}

const INTEREST_SELECT = "SELECT id, from_profile_id, to_profile_id, initiated_by_id, approved_by_id, source, status, sent_at, responded_at, expires_at, created_at FROM interest_requests";

// ------------------------------------------------------------------ routes

export function registerBrokers(app: FastifyInstance): void {
  // ---------------------------------------------------------------- account and application
  route(app, "GET", "brokers/me/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    return { data: await brokerProfileData(await brokerProfileOf(user.id)) };
  });

  route(app, "PATCH", "brokers/me/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    const values = parsePartial(
      {
        business_name: string({ max: 120, required: false, allowBlank: true }),
        service_areas: stringList({ maxLength: 100, maxItems: 10 }),
        languages: pkList(),
        office_address: string({ max: 300, required: false, allowBlank: true }),
        about: string({ max: 1000, required: false, allowBlank: true }),
      },
      request.body,
    );
    if (values.languages && values.languages.length > 10) throw new ValidationError({ languages: ["Ensure this field has no more than 10 elements."] });
    return { data: await brokerProfileData(await updateBrokerProfile(user.id, values, request)) };
  });

  route(app, "POST", "brokers/me/submit/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    return { data: await brokerProfileData(await submitApplication(user.id, request)), message: "Application submitted for review." };
  });

  route(app, "GET", "brokers/overview/", "required", async (request) => {
    const me = (await requireApprovedBroker(request.user)).user_id;
    await expireInvitations();
    await expireStaleInterests();
    const visible = (
      await query<{ candidate_profile_id: string }>(
        pool,
        `SELECT c.candidate_profile_id FROM broker_clients c WHERE c.broker_id = $1 AND c.status = 'active'
            AND EXISTS (SELECT 1 FROM broker_permissions bp WHERE bp.client_id = c.id AND bp.scope = 'view_interest_status' AND bp.revoked_at IS NULL)`,
        [me],
      )
    ).map((r) => r.candidate_profile_id);
    const n = async (sql: string, params: unknown[]) => (await one<{ n: number }>(pool, sql, params))!.n;
    const plan = await effectivePlan(me, "broker");
    return {
      data: {
        usage: await usage(me),
        plan: plan ? await planData(plan.id) : null,
        subscription: await currentSubscriptionData(me, "broker"),
        active_clients: await n("SELECT count(*)::int AS n FROM broker_clients WHERE broker_id = $1 AND status = 'active'", [me]),
        pending_invitations: await n("SELECT count(*)::int AS n FROM broker_invitations WHERE broker_id = $1 AND status = 'pending'", [me]),
        shared_suggestions_waiting: await n("SELECT count(*)::int AS n FROM broker_match_suggestions WHERE broker_id = $1 AND status = 'shared'", [me]),
        // Only clients who granted view_interest_status are counted.
        interests_needing_attention: await n("SELECT count(*)::int AS n FROM interest_requests WHERE to_profile_id = ANY($1::uuid[]) AND status = 'sent'", [visible]),
        active_matches: await n(
          "SELECT count(*)::int AS n FROM interest_requests WHERE (from_profile_id = ANY($1::uuid[]) OR to_profile_id = ANY($1::uuid[])) AND status = 'accepted'",
          [visible],
        ),
      },
    };
  });

  // ---------------------------------------------------------------- invitations
  route(app, "GET", "brokers/invitations/", "required", async (request) => {
    const user = request.user!;
    await requireApprovedBroker(user);
    await expireInvitations();
    const status = queryParam(request, "status");
    const filter = status && ["pending", "accepted", "declined", "expired", "revoked"].includes(status);
    const where = filter ? "broker_id = $1 AND status = $2" : "broker_id = $1";
    const params = filter ? [user.id, status] : [user.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_invitations WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        (await query<BrokerInvitationRow>(pool, `SELECT ${BROKER_INVITATION_COLUMNS} FROM broker_invitations WHERE ${where} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, params)).map(
          invitationForBroker,
        ),
    );
  });

  route(app, "POST", "brokers/invitations/", "required", async (request) => {
    await requireApprovedBroker(request.user);
    const input = parse(
      {
        channel: choice(CHANNELS),
        contact: string({ max: 254 }),
        client_label: string({ max: 80 }),
        message: string({ max: 300, required: false, allowBlank: true }),
      },
      request.body,
    );
    const inv = await createInvitation(request.user!.id, input, request);
    return { data: invitationForBroker(inv), message: deliveryMessage(inv, "Invitation sent."), status: 201 };
  });

  route(app, "POST", "brokers/invitations/:invitationId/resend/", "required", async (request) => {
    const inv = await ownInvitation(request);
    const { contact } = parse({ contact: string({ max: 254 }) }, request.body);
    const updated = await resendInvitation(request.user, inv.id, contact, request);
    return { data: invitationForBroker(updated), message: deliveryMessage(updated, "Invitation sent again.") };
  });

  route(app, "POST", "brokers/invitations/:invitationId/revoke/", "required", async (request) => {
    const inv = await ownInvitation(request);
    return { data: invitationForBroker(await revokeInvitation(inv.id, request.user!.id, request)) };
  });

  // ---------------------------------------------------------------- clients
  route(app, "GET", "brokers/clients/", "required", async (request) => {
    await requireApprovedBroker(request.user);
    const conditions = ["c.broker_id = $1"];
    const params: unknown[] = [request.user!.id];
    const status = queryParam(request, "status") ?? "active";
    if (["active", "revoked", "ended", "closed"].includes(status)) {
      params.push(status);
      conditions.push(`c.status = $${params.length}`);
    }
    const q = (queryParam(request, "q") ?? "").trim().slice(0, 80);
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`, q.toUpperCase());
      conditions.push(`(c.client_label ILIKE $${params.length - 1} OR p.display_name ILIKE $${params.length - 1} OR upper(p.profile_code) = $${params.length})`);
    }
    const where = conditions.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_clients c JOIN candidate_profiles p ON p.id = c.candidate_profile_id WHERE ${where}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<Client>(pool, `${CLIENT_SELECT} WHERE ${where} ORDER BY c.linked_at DESC, c.id LIMIT ${limit} OFFSET ${offset}`, params);
        const out = [];
        for (const c of rows) out.push(await clientForBroker(c));
        return out;
      },
    );
  });

  route(app, "GET", "brokers/clients/:clientId/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request));
    const scopes = await brokerActiveScopes(pool, d.client.id);
    const data = await clientForBroker(d.client, scopes.has("view_contact_details"));
    data.activity = await query(
      pool,
      "SELECT action, created_at, details FROM broker_activity WHERE client_id = $1 AND actor_id = $2 ORDER BY created_at DESC, id LIMIT 20",
      [d.client.id, request.user!.id],
    );
    return { data };
  });

  route(app, "POST", "brokers/clients/:clientId/end/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request));
    await endRelationship(request.user!.id, d.client, false, request);
    return { data: await clientForBroker(await reloadClient(d.client.id)), message: "You are no longer linked with this client." };
  });

  route(app, "GET", "brokers/clients/:clientId/profile/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "view_profile");
    const edit = (await brokerActiveScopes(pool, d.client.id)).get("edit_profile");
    const data = profileData((await profileById(pool, d.profileId, request.lang))!);
    data.editable_sections = edit ? (edit.fields.length ? edit.fields : [...DELEGATE_EDITABLE_SECTIONS]) : [];
    return { data };
  });

  route(app, "PATCH", "brokers/clients/:clientId/profile/", "required", async (request) => {
    await authorize(request.user, clientParam(request), "view_profile"); // foreign or ended links fail first
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body) ? (request.body as Record<string, unknown>) : {};
    const payload = Object.fromEntries(Object.entries(body).filter(([k]) => k !== "version"));
    const unknown = Object.keys(payload).filter((k) => !(k in FIELD_TO_SECTION));
    if (unknown.length) throw new AppError("These details cannot be changed here.", "field_not_editable", 403, { fields: unknown });
    const sections = new Set(Object.keys(payload).map((k) => FIELD_TO_SECTION[k as ProfileField]!));
    if (sections.has("identity")) throw new AppError("Only the candidate can change these details.", "candidate_only", 403, { sections: ["identity"] });
    const d = await authorize(request.user, clientParam(request), "edit_profile", sections);
    await throttle(request.user!.id);
    const current = (await profileById(pool, d.profileId, request.lang))!;
    const changes = await validateProfileChanges(payload, current);
    const changed = await updateProfile(d.profileId, changes, { actorId: request.user!.id, actorRole: "broker", expectedVersion: body.version, request });
    if (changed.length) {
      await recordActivity(pool, d.client, request.user!.id, "profile.edited", { type: "candidateprofile", id: d.profileId }, { fields: changed });
      if (d.client.owner_user_id) {
        await notify(pool, d.client.owner_user_id, "broker.profile", "broker.profile.edited.title", "broker.profile.edited.body", {
          params: { name: await brokerName(request.user!.id) },
          data: { path: "/candidate/history" },
        });
      }
    }
    return { data: profileData((await profileById(pool, d.profileId, request.lang))!) };
  });

  // Searches as the client: both members' preferences and privacy apply. Results count towards the daily view cap.
  route(app, "GET", "brokers/clients/:clientId/search/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const plan = await requirePlan(request.user!.id);
    await throttle(request.user!.id);
    const { extra } = searchParams(request.query as Record<string, string | undefined>);
    const sort = sortParam((request.query as Record<string, string | undefined>).sort);
    const results = sortProfiles(await eligibleProfilesFor((await subjectById(d.profileId))!, extra), sort);
    return pageList(request, results, async (page) => {
      const ids = page.map((p) => p.id);
      await recordProfileViews(request.user!.id, plan, ids);
      return brokerCards(d.profileId, ids, request.lang);
    });
  });

  route(app, "GET", "brokers/clients/:clientId/profiles/:profileId/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const plan = await requirePlan(request.user!.id);
    await ensureCanDiscover((await subjectById(d.profileId))!);
    const id = await target(d, (request.params as { profileId: string }).profileId);
    await recordProfileViews(request.user!.id, plan, [id]);
    return { data: (await brokerCards(d.profileId, [id], request.lang))[0] };
  });

  route(app, "GET", "brokers/clients/:clientId/suggestions/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const status = queryParam(request, "status");
    const filter = status && ["saved", "shared", "approved", "dismissed", "removed", "unavailable"].includes(status);
    const where = `client_id = $1 AND broker_id = $2${filter ? " AND status = $3" : ""}`;
    const params = filter ? [d.client.id, request.user!.id, status] : [d.client.id, request.user!.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_match_suggestions WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        suggestionsForBroker(d.profileId, await query<SuggestionRow>(pool, `${SUGGESTION_SELECT} WHERE ${where} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, params), request.lang),
    );
  });

  route(app, "POST", "brokers/clients/:clientId/suggestions/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const body = targetBody(request.body);
    const id = await saveSuggestion(d.client, request.user!.id, await target(d, body.profile_id), body.note);
    return { data: await suggestionForBrokerById(d, id, request.lang), message: "Saved to your suggestions.", status: 201 };
  });

  route(app, "POST", "brokers/clients/:clientId/suggestions/:suggestionId/share/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const id = await ownSuggestion(d, request);
    await shareSuggestion(d.client, id, request.user!.id);
    return { data: await suggestionForBrokerById(d, id, request.lang), message: "Shared with your client for their decision." };
  });

  route(app, "POST", "brokers/clients/:clientId/suggestions/:suggestionId/remove/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "suggest_matches");
    const id = await ownSuggestion(d, request);
    await removeSuggestion(d.client, id, request.user!.id);
    return { data: await suggestionForBrokerById(d, id, request.lang) };
  });

  // GET: interest status only (view_interest_status). POST: submit an interest for the client (send_interest).
  route(app, "GET", "brokers/clients/:clientId/interests/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "view_interest_status");
    await expireStaleInterests();
    const where = "(from_profile_id = $1 OR (to_profile_id = $1 AND status NOT IN ('awaiting_candidate', 'discarded')))";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM interest_requests WHERE ${where}`, [d.profileId]))!.n,
      async (limit, offset) =>
        interestStatusRows(d.profileId, await query<InterestRow>(pool, `${INTEREST_SELECT} WHERE ${where} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, [d.profileId]), request.lang),
    );
  });

  route(app, "POST", "brokers/clients/:clientId/interests/", "required", async (request) => {
    const d = await authorize(request.user, clientParam(request), "send_interest");
    const body = targetBody(request.body);
    const interest = await submitInterest(d.client, request.user!.id, await target(d, body.profile_id), request);
    return { data: (await interestStatusRows(d.profileId, [interest], request.lang))[0], message: "Interest sent on your client's behalf.", status: 201 };
  });

  // ---------------------------------------------------------------- candidate side
  route(app, "GET", "candidate/brokers/invitations/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const out = [];
    for (const inv of await invitationsForCandidate(user.id)) out.push(await invitationForCandidate(inv));
    return { data: out };
  });

  route(app, "POST", "candidate/brokers/invitations/resolve/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const token = tokenBody(request.body);
    return { data: await invitationForCandidate(await resolveInvitation(user.id, { token: token || undefined })) };
  });

  route(app, "POST", "candidate/brokers/invitations/:invitationId/:decision/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const { invitationId, decision } = request.params as { invitationId: string; decision: string };
    if (!isUuid(invitationId) || !["accept", "decline"].includes(decision)) throw notFound();
    const token = tokenBody(request.body);
    const id = invitationId.toLowerCase();
    const inv = await resolveInvitation(user.id, token ? { token } : { invitationId: id });
    if (inv.id !== id) throw notFound();
    if (decision === "accept") {
      const clientId = await acceptInvitation(user.id, user.roles, inv, request);
      return { data: await clientForCandidate(await reloadClient(clientId)), message: "The broker is linked. They have no permissions until you grant them." };
    }
    await declineInvitation(user.id, inv, request);
    return { data: { id: inv.id, status: "declined" } };
  });

  route(app, "GET", "candidate/brokers/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const profile = await getOrCreateProfile(user.id, request.lang);
    const out = [];
    for (const c of await query<Client>(pool, `${CLIENT_SELECT} WHERE c.candidate_profile_id = $1 ORDER BY c.linked_at DESC, c.id`, [profile.id])) out.push(await clientForCandidate(c));
    return { data: out };
  });

  // PUT replaces this broker's grants with exactly the list sent.
  route(app, "PUT", "candidate/brokers/:clientId/permissions/", "required", async (request) => {
    const client = await ownClient(request);
    const grants = grantsBody(request.body, BROKER_SCOPES, BROKER_SCOPES.length);
    const changes = await setPermissions(request.user!.id, client, grants, request);
    return { data: { ...(await clientForCandidate(client)), changes } };
  });

  route(app, "DELETE", "candidate/brokers/:clientId/permissions/:scope/", "required", async (request) => {
    const { scope } = request.params as { scope: string };
    if (!(BROKER_SCOPES as readonly string[]).includes(scope)) throw notFound();
    const client = await ownClient(request);
    const changes = await revokeScope(request.user!.id, client, scope as BrokerScope, request);
    return { data: { ...(await clientForCandidate(client)), changes } };
  });

  route(app, "POST", "candidate/brokers/:clientId/revoke/", "required", async (request) => {
    const client = await ownClient(request);
    await endRelationship(request.user!.id, client, true, request);
    return { data: await clientForCandidate(await reloadClient(client.id)), message: "The broker no longer has access to your profile." };
  });

  route(app, "GET", "candidate/brokers/activity/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const profile = await getOrCreateProfile(user.id, request.lang);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_activity WHERE candidate_profile_id = $1", [profile.id]))!.n,
      async (limit, offset) =>
        query(
          pool,
          `SELECT a.id, a.action, u.full_name AS actor, a.details, a.created_at FROM broker_activity a JOIN users u ON u.id = a.actor_id
            WHERE a.candidate_profile_id = $1 ORDER BY a.created_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`,
          [profile.id],
        ),
    );
  });

  // Suggestions a broker shared. Saved-but-unshared ones stay private to the broker.
  route(app, "GET", "candidate/brokers/suggestions/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const profile = await getOrCreateProfile(user.id, request.lang);
    const where = "candidate_profile_id = $1 AND status IN ('shared', 'approved', 'dismissed', 'unavailable')";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_match_suggestions WHERE ${where}`, [profile.id]))!.n,
      async (limit, offset) =>
        suggestionsForCandidate(profile.id, await query<SuggestionRow>(pool, `${SUGGESTION_SELECT} WHERE ${where} ORDER BY shared_at DESC NULLS LAST, id LIMIT ${limit} OFFSET ${offset}`, [profile.id]), request.lang),
    );
  });

  route(app, "POST", "candidate/brokers/suggestions/:suggestionId/:decision/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const { suggestionId, decision } = request.params as { suggestionId: string; decision: string };
    if (!isUuid(suggestionId) || !["approve", "dismiss"].includes(decision)) throw notFound();
    const profile = await getOrCreateProfile(user.id, request.lang);
    const s = await one<{ id: string; status: string }>(pool, "SELECT id, status FROM broker_match_suggestions WHERE id = $1 AND candidate_profile_id = $2", [suggestionId, profile.id]);
    if (!s || s.status === "saved") throw notFound();
    await decideSuggestion(user.id, s.id, decision === "approve", request);
    return { data: (await suggestionsForCandidate(profile.id, [(await one<SuggestionRow>(pool, `${SUGGESTION_SELECT} WHERE id = $1`, [s.id]))!], request.lang))[0] };
  });

  route(app, "POST", "candidate/brokers/report/:brokerId/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const { brokerId } = request.params as { brokerId: string };
    if (!isUuid(brokerId)) throw notFound();
    const broker = await one<{ id: string }>(
      pool,
      "SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id AND r.code = 'broker_owner' WHERE u.id = $1 LIMIT 1",
      [brokerId],
    );
    if (!broker) throw notFound();
    const input = parse({ reason: choice(REPORT_REASONS), details: string({ max: 1000, required: false, allowBlank: true }) }, request.body);
    const report = await reportBroker(user.id, broker.id, input.reason, input.details, request);
    return { data: report, message: "Thank you. Our team will review this.", status: 201 };
  });
}

