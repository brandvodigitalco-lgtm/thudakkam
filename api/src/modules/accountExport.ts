/**
 * Self-service data export (port of backend/authentication/data_export.py and DataExportView).
 * Needs a step-up code sent to the registered mobile, is limited per account per day, is audited,
 * and returns the member's own data as JSON, built from the same views the app already shows, so
 * nothing appears here that the member could not already see.
 *
 * Deliberately left out (owner / counsel questions, PHASE_8_REPORT OD-6): messages other members
 * sent, reports about the member, moderation evidence and staff notes, identity document files,
 * other members' personal data held by a broker or guardian account (counts only), and hashes,
 * secrets, encrypted fields and IP addresses.
 */
import type { FastifyInstance } from "fastify";

import { route } from "../app.js";
import { codeDestination, verifyOtp } from "../auth/otp.js";
import { userById, type UserRow } from "../auth/users.js";
import { BROKER_PROFILE_COLUMNS, CLIENT_SELECT, type BrokerProfileRow, type Client } from "../brokers/access.js";
import { listPhotos, photoData } from "../candidates/photos.js";
import { preferencesData, privacyOf, profileData, profileOfOwner } from "../candidates/profiles.js";
import { audit } from "../core/audit.js";
import { AppError, rateLimited } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import { digits, parse } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { relationshipsWhere } from "../guardians/access.js";
import { bodyOf, type MessageRow } from "../messaging/conversations.js";
import { preferencesFor } from "../notifications/preferences.js";
import { INVOICE_SELECT, invoiceData, type InvoiceRow } from "../payments/invoices.js";
import { ORDER_SELECT, type OrderRow } from "../payments/services.js";
import { subscriptionsData } from "../subscriptions/data.js";
import { meData } from "./auth.js";
import { orderData } from "./billing.js";
import { brokerProfileData, clientForCandidate } from "./brokers.js";
import { relationshipForCandidate } from "./family.js";
import { relationshipForGuardian } from "./guardians.js";
import { APPEAL_COLUMNS, type AppealRow } from "../moderation/appeals.js";
import { OWN_REPORT_SELECT, ownAppeal, ownReport, type OwnReportRow } from "./moderation.js";
import { NOTIFICATION_COLUMNS, notificationsData, type NotificationRow } from "./notifications.js";
import { memberCaseDetail } from "./support.js";

const EXPORT_FORMAT_VERSION = 1;

async function account(user: UserRow) {
  const data: Record<string, unknown> = { ...(await meData(user.id)) };
  data.sessions = await query(
    pool,
    `SELECT device_name, platform, created_at AS signed_in_at, last_used_at, revoked_at AS signed_out_at
       FROM user_sessions WHERE user_id = $1 ORDER BY created_at DESC`,
    [user.id],
  );
  return data;
}

async function candidate(user: UserRow, lang: Language) {
  const profile = await profileOfOwner(pool, user.id, lang);
  if (!profile) return null;
  const pid = profile.id;
  const interests = await query<{ from_profile_id: string; from_code: string; to_code: string; status: string; created_at: Date; responded_at: Date | null }>(
    pool,
    `SELECT i.from_profile_id, f.profile_code AS from_code, t.profile_code AS to_code, i.status, i.created_at, i.responded_at
       FROM interest_requests i JOIN candidate_profiles f ON f.id = i.from_profile_id JOIN candidate_profiles t ON t.id = i.to_profile_id
      WHERE i.from_profile_id = $1 OR i.to_profile_id = $1 ORDER BY i.created_at, i.id`,
    [pid],
  );
  const messages = await query<MessageRow>(pool, "SELECT * FROM messages WHERE sender_profile_id = $1 ORDER BY created_at, id", [pid]);
  return {
    profile: profileData(profile),
    partner_preferences: await preferencesData(pool, pid, lang),
    privacy: await privacyOf(pool, pid),
    photos: (await listPhotos(pool, pid)).sort((a, b) => +a.created_at - +b.created_at).map((p) => photoData(p)),
    interests: interests.map((i) => {
      const sent = i.from_profile_id === pid;
      return { direction: sent ? "sent" : "received", profile_code: sent ? i.to_code : i.from_code, status: i.status, created_at: i.created_at, responded_at: i.responded_at };
    }),
    connections: await query(
      pool,
      `SELECT CASE WHEN c.profile_a_id = $1 THEN b.profile_code ELSE a.profile_code END AS profile_code, c.status, c.created_at AS since
         FROM match_connections c JOIN candidate_profiles a ON a.id = c.profile_a_id JOIN candidate_profiles b ON b.id = c.profile_b_id
        WHERE c.profile_a_id = $1 OR c.profile_b_id = $1 ORDER BY c.created_at, c.id`,
      [pid],
    ),
    shortlist: await query(
      pool,
      `SELECT p.profile_code, s.note, s.created_at AS added_at FROM shortlists s JOIN candidate_profiles p ON p.id = s.profile_id
        WHERE s.owner_profile_id = $1 ORDER BY s.created_at, s.id`,
      [pid],
    ),
    recently_viewed: await query(
      pool,
      `SELECT p.profile_code, r.last_viewed_at FROM recently_viewed_profiles r JOIN candidate_profiles p ON p.id = r.profile_id
        WHERE r.viewer_id = $1 ORDER BY r.last_viewed_at DESC, r.id`,
      [pid],
    ),
    saved_searches: await query(pool, "SELECT name, params, notify, created_at FROM saved_searches WHERE profile_id = $1 ORDER BY created_at, id", [pid]),
    photo_requests_sent: await query(
      pool,
      `SELECT p.profile_code, r.status, r.created_at, r.decided_at FROM photo_access_requests r JOIN candidate_profiles p ON p.id = r.owner_profile_id
        WHERE r.requester_profile_id = $1 ORDER BY r.created_at, r.id`,
      [pid],
    ),
    blocked_profiles: await query(
      pool,
      `SELECT p.profile_code, b.created_at AS blocked_at FROM blocked_users b JOIN candidate_profiles p ON p.id = b.blocked_id
        WHERE b.blocker_id = $1 ORDER BY b.created_at, b.id`,
      [pid],
    ),
    messages_sent: messages.map((m) => ({ conversation_id: m.conversation_id, body: bodyOf(m), sent_at: m.created_at })),
  };
}

async function familyAndBrokers(user: UserRow, profileId: string | null) {
  const out: Record<string, unknown> = {};
  if (profileId) {
    const rels = await relationshipsWhere("g.candidate_profile_id = $1", [profileId], "g.created_at, g.id");
    out.guardians_of_my_profile = await Promise.all(rels.map((r) => relationshipForCandidate(r, true)));
    const clients = await query<Client>(pool, `${CLIENT_SELECT} WHERE c.candidate_profile_id = $1 ORDER BY c.created_at, c.id`, [profileId]);
    out.brokers_of_my_profile = await Promise.all(clients.map((c) => clientForCandidate(c)));
  }
  const asGuardian = await relationshipsWhere("g.guardian_id = $1", [user.id], "g.created_at, g.id");
  if (asGuardian.length) out.as_guardian = await Promise.all(asGuardian.map((r) => relationshipForGuardian(r)));
  const broker = await one<BrokerProfileRow>(pool, `SELECT ${BROKER_PROFILE_COLUMNS} FROM broker_profiles WHERE user_id = $1`, [user.id]);
  if (broker) {
    out.broker_profile = await brokerProfileData(broker);
    out.broker_client_count = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_clients WHERE broker_id = $1", [user.id]))!.n;
  }
  return out;
}

async function consents(user: UserRow, profileId: string | null) {
  return query(
    pool,
    `SELECT action, grantee_type, scopes, policy_version, actor_id = $1 AS by_me, occurred_at FROM consent_records
      WHERE actor_id = $1 OR ($2::uuid IS NOT NULL AND candidate_profile_id = $2) ORDER BY occurred_at, id`,
    [user.id, profileId],
  );
}

async function billing(user: UserRow) {
  const subs = await query<{ id: string }>(pool, "SELECT id FROM subscriptions WHERE user_id = $1 ORDER BY created_at, id", [user.id]);
  const orders = await query<OrderRow>(pool, `${ORDER_SELECT} WHERE o.user_id = $1 ORDER BY o.created_at, o.id`, [user.id]);
  const invoices = await query<InvoiceRow>(pool, `${INVOICE_SELECT} WHERE i.user_id = $1 ORDER BY i.created_at, i.id`, [user.id]);
  return {
    subscriptions: await subscriptionsData(subs.map((s) => s.id)),
    orders: await Promise.all(orders.map((o) => orderData(o))),
    invoices: invoices.map(invoiceData),
  };
}

/** Actions taken on the account and the member's own appeals. The internal reason, the lift reason
 * and who acted or decided stay out, as they do in the app. */
async function moderation(user: UserRow) {
  const actions = await query(pool, "SELECT id, action, created_at, ends_at, lifted_at FROM moderation_actions WHERE target_user_id = $1 ORDER BY created_at, id", [user.id]);
  const appeals = await query<AppealRow>(pool, `SELECT ${APPEAL_COLUMNS} FROM moderation_appeals WHERE user_id = $1 ORDER BY created_at, id`, [user.id]);
  return { moderation_actions_on_my_account: actions, my_appeals: appeals.map(ownAppeal) };
}

async function activity(user: UserRow) {
  const lang = user.preferred_language;
  const notes = await query<NotificationRow>(pool, `SELECT ${NOTIFICATION_COLUMNS} FROM notifications WHERE user_id = $1 ORDER BY created_at, id`, [user.id]);
  const cases = await query<{ id: string }>(pool, "SELECT id FROM support_cases WHERE requester_id = $1 ORDER BY created_at, id", [user.id]);
  const reports = await query<OwnReportRow>(pool, `${OWN_REPORT_SELECT} WHERE r.reporter_id = $1 ORDER BY r.created_at, r.id`, [user.id]);
  return {
    notifications: await notificationsData(notes, lang),
    notification_preferences: await preferencesFor(user.id, lang),
    support_cases: await Promise.all(cases.map((c) => memberCaseDetail(user.id, c.id))),
    reports_i_filed: reports.map(ownReport),
    identity_verification: await query(
      pool,
      `SELECT document_type, status, submitted_at, decided_at, documents_purged_at AS documents_deleted_at
         FROM verification_cases WHERE user_id = $1 ORDER BY submitted_at, id`,
      [user.id],
    ),
  };
}

export async function buildExport(user: UserRow): Promise<Record<string, unknown>> {
  const cand = await candidate(user, user.preferred_language);
  const profileId = cand ? (cand.profile.id as string) : null;
  return {
    format_version: EXPORT_FORMAT_VERSION,
    generated_at: new Date().toISOString(),
    account: await account(user),
    candidate: cand,
    ...(await familyAndBrokers(user, profileId)),
    consent_history: await consents(user, profileId),
    billing: await billing(user),
    ...(await activity(user)),
    ...(await moderation(user)),
    not_included: [
      "Messages other members sent to you",
      "Reports about you, moderation evidence, internal reasons and staff notes",
      "Identity document files",
      "Personal data of other members",
    ],
  };
}

/** The member's calendar day in India, like Django's timezone.localdate() with TIME_ZONE Asia/Kolkata. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export function registerAccountExport(app: FastifyInstance): void {
  route(app, "POST", "account/export/", "required", async (request) => {
    const body = parse({ code: digits(6) }, request.body);
    const user = await userById(pool, request.user!.id);
    if (!user) throw new AppError("User not found", "user_not_found", 401);
    const key = `data-export:${user.id}:${today()}`;
    const limit = await getSetting("account.data_exports_per_day");
    const used = (await one<{ count: number }>(pool, "SELECT count FROM api_rate_limits WHERE key = $1 AND window_ends_at > now()", [key]))?.count ?? 0;
    if (used >= limit) throw rateLimited("You have downloaded your data the maximum number of times today. Try again tomorrow.", "export_limit");
    await verifyOtp(codeDestination(user), "step_up", body.code);
    const data = await buildExport(user);
    await query(
      pool,
      `INSERT INTO api_rate_limits (key, count, window_ends_at) VALUES ($1, 1, now() + interval '1 day')
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN api_rate_limits.window_ends_at <= now() THEN 1 ELSE api_rate_limits.count + 1 END,
         window_ends_at = CASE WHEN api_rate_limits.window_ends_at <= now() THEN now() + interval '1 day' ELSE api_rate_limits.window_ends_at END`,
      [key],
    );
    await audit(pool, "account.data_exported", { actorId: user.id, targetType: "authentication.user", targetId: user.id }, request);
    return { data, message: "Your data is ready." };
  });
}
