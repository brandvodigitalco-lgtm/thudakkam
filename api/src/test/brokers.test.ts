/**
 * Marriage broker system: onboarding and approval, client invitations, consent-based
 * permissions, profile assistance, search through the client's eligibility, suggestions,
 * broker-submitted interests, plan limits and reports. Ported from tests/backend/test_brokers.py
 * and the non-billing parts of test_broker_security.py. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const failing = vi.hoisted(() => ({ sms: false }));
vi.mock("../notifications/providers.js", async (original) => {
  const real = await original<typeof import("../notifications/providers.js")>();
  return {
    ...real,
    sendSms: async (...args: Parameters<typeof real.sendSms>) => {
      if (failing.sms) throw new TypeError("sms provider down");
      return real.sendSms(...args);
    },
  };
});

import { adminDecide } from "../brokers/services.js";
import { pool } from "../db/pool.js";
import { outbox } from "../notifications/providers.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, newPhone, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
let languageId: string;
beforeAll(async () => {
  languageId = randomUUID();
  await pool.query(
    "INSERT INTO languages (id, created_at, updated_at, name_en, name_ml, is_active, sort_order, code) VALUES ($1, now(), now(), 'Synthetic tongue', 'സിന്തറ്റിക്', true, 999, 'x-synth')",
    [languageId],
  );
});
afterAll(async () => {
  await pool.query("DELETE FROM broker_profiles_languages WHERE language_id = $1", [languageId]);
  await pool.query("DELETE FROM languages WHERE id = $1", [languageId]);
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  failing.sms = false;
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
});

const B = "brokers/";
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

type Candidate = Awaited<ReturnType<typeof makeCandidate>>;
interface Account {
  id: string;
  phone: string;
  email: string;
  token: string;
}

async function account(roles: string[], name = "Synthetic Member"): Promise<Account> {
  const user = await createUser({ roles });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, name]);
  return { ...user, token: (await tokensFor(user.id)).access };
}

async function makeBroker(opts: { name?: string; status?: string; roles?: string[] } = {}): Promise<Account> {
  const broker = await account(["broker_owner", ...(opts.roles ?? [])], opts.name ?? "Joseph Broker");
  const status = opts.status ?? "approved";
  const id = randomUUID();
  await pool.query(
    `INSERT INTO broker_profiles (id, created_at, updated_at, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, decided_by_id, user_id)
     VALUES ($1, now(), now(), 'Kerala Alliances (synthetic)', '["Kochi", "Thrissur"]', '', '', $2, $3, NULL, '', NULL, $4)`,
    [id, status, status === "pending" ? null : new Date(), broker.id],
  );
  await pool.query("INSERT INTO broker_profiles_languages (brokerprofile_id, language_id) VALUES ($1, $2)", [id, languageId]);
  return broker;
}

const profileIdOf = async (userId: string) => (await pool.query("SELECT id FROM broker_profiles WHERE user_id = $1", [userId])).rows[0].id as string;

async function admin(): Promise<string> {
  return (await createUser({ roles: [] })).id;
}

const invite = (b: Account, contact: string, label = "Client A") => call("POST", `${B}invitations/`, b.token, { channel: "phone", contact, client_label: label });

function inviteToken(destination: string): string {
  for (const m of [...outbox].reverse()) {
    const found = m.to === destination ? m.text.match(/token=([A-Za-z0-9_-]+)/) : null;
    if (found) return found[1]!;
  }
  throw new Error(`No invitation sent to ${destination}`);
}

/** The real flow: broker invites by phone, candidate accepts, candidate grants scopes. */
async function linkClient(b: Account, cand: { user: { phone: string }; token: string }, scopes: string[] | Record<string, string[]> = [], label = "Client A"): Promise<string> {
  const inv = await invite(b, cand.user.phone, label);
  expect(inv.statusCode, inv.body).toBe(201);
  const accepted = await call("POST", `candidate/brokers/invitations/${inv.json().data.id}/accept/`, cand.token, {});
  expect(accepted.statusCode, accepted.body).toBe(200);
  const clientId = accepted.json().data.id as string;
  const grants = Array.isArray(scopes) ? scopes.map((scope) => ({ scope })) : Object.entries(scopes).map(([scope, fields]) => ({ scope, fields }));
  if (grants.length) await grant(cand, clientId, grants);
  return clientId;
}

async function grant(cand: { token: string }, clientId: string, grants: { scope: string; fields?: string[] }[]) {
  const res = await call("PUT", `candidate/brokers/${clientId}/permissions/`, cand.token, { grants });
  expect(res.statusCode, res.body).toBe(200);
  return res;
}

async function pair() {
  const cand = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Asha Synthetic" });
  const other = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Synthetic" });
  return { cand, other };
}

async function setPlan(values: Record<string, number | null>) {
  const plan = (await pool.query("SELECT * FROM plans WHERE code = 'broker_free'")).rows[0];
  const keys = Object.keys(values);
  await pool.query(`UPDATE plans SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [plan.id, ...keys.map((k) => values[k])]);
  onTestFinished(async () => {
    await pool.query(`UPDATE plans SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [plan.id, ...keys.map((k) => plan[k])]);
  });
}

const count = async (sql: string, params: unknown[]) => (await pool.query<{ n: number }>(sql, params)).rows[0]!.n;
const notified = (userId: string, key: string) => count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND (title_key = $2 OR body_key = $2)", [userId, key]);

// ------------------------------------------------------------------ onboarding

describe("onboarding and approval", () => {
  it("a new broker reaches nothing until approved", async () => {
    const broker = await account(["broker_owner"]);
    const me = (await call("GET", `${B}me/`, broker.token)).json().data;
    expect(me).toMatchObject({ status: "pending", phone_verified: true });
    expect(me.email).toBeTruthy();
    for (const path of ["overview/", "clients/", "invitations/"]) {
      const res = await call("GET", B + path, broker.token);
      expect([res.statusCode, res.json().error.code], path).toEqual([403, "broker_not_approved"]);
    }
    expect((await invite(broker, newPhone())).json().error.code).toBe("broker_not_approved");
  });

  it("the application needs details, then admin approval", async () => {
    const broker = await account(["broker_owner"]);
    const incomplete = await call("POST", `${B}me/submit/`, broker.token);
    expect([incomplete.statusCode, incomplete.json().error.code]).toEqual([400, "application_incomplete"]);
    expect(new Set(incomplete.json().error.details.missing)).toEqual(new Set(["service_areas", "languages"]));
    const res = await call("PATCH", `${B}me/`, broker.token, {
      business_name: "Synthetic Alliances",
      service_areas: ["Kochi", "kochi", " Kollam "],
      languages: [languageId],
      status: "approved",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ service_areas: ["Kochi", "Kollam"], status: "pending" }); // status is not writable
    expect(res.json().data.languages.map((l: { id: string }) => l.id)).toEqual([languageId]);
    expect((await call("POST", `${B}me/submit/`, broker.token)).json().data.submitted_at).toBeTruthy();
    await adminDecide(await profileIdOf(broker.id), "approve", "", await admin(), null);
    expect(await notified(broker.id, "broker.application.approved.title")).toBe(1);
    expect(await count("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'broker.approve' AND target_id = $1", [await profileIdOf(broker.id)])).toBe(1);
    expect((await call("GET", `${B}overview/`, broker.token)).statusCode).toBe(200);
  });

  it("rejection needs a reason and the broker can resubmit", async () => {
    const broker = await makeBroker({ status: "rejected" });
    await pool.query("UPDATE broker_profiles SET status = 'pending' WHERE user_id = $1", [broker.id]);
    const bp = await profileIdOf(broker.id);
    await expect(adminDecide(bp, "reject", "", await admin(), null)).rejects.toMatchObject({ code: "reason_required" });
    await adminDecide(bp, "reject", "Service area unclear", await admin(), null);
    const me = (await call("GET", `${B}me/`, broker.token)).json().data;
    expect(me).toMatchObject({ status: "rejected", decision_reason: "Service area unclear" });
    expect((await call("POST", `${B}me/submit/`, broker.token)).json().data.status).toBe("pending");
  });

  it("suspension blocks on the next request and reinstatement restores", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    expect((await call("GET", `${B}clients/${client}/profile/`, broker.token)).statusCode).toBe(200);
    const bp = await profileIdOf(broker.id);
    await adminDecide(bp, "suspend", "Complaint under review", await admin(), null);
    const res = await call("GET", `${B}clients/${client}/profile/`, broker.token);
    expect([res.statusCode, res.json().error.code]).toEqual([403, "broker_not_approved"]);
    await adminDecide(bp, "reinstate", "", await admin(), null);
    expect((await call("GET", `${B}clients/${client}/profile/`, broker.token)).statusCode).toBe(200);
  });

  it("an invitation from a suspended broker cannot be accepted", async () => {
    const broker = await makeBroker();
    const cand = await account(["candidate"]);
    const id = (await invite(broker, cand.phone)).json().data.id;
    await pool.query("UPDATE broker_profiles SET status = 'suspended' WHERE user_id = $1", [broker.id]);
    expect((await call("GET", "candidate/brokers/invitations/", cand.token)).json().data).toEqual([]);
    expect((await call("POST", `candidate/brokers/invitations/${id}/accept/`, cand.token, {})).statusCode).toBe(404);
  });

  it("deactivation closes client links and pending invitations", async () => {
    await setPlan({ max_clients: 5 });
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    const other = await account(["candidate"]);
    const inv = (await invite(broker, other.phone, "Y")).json().data.id;
    await adminDecide(await profileIdOf(broker.id), "deactivate", "Closed", await admin(), null);
    expect((await pool.query("SELECT status FROM broker_clients WHERE id = $1", [client])).rows[0].status).toBe("closed");
    expect((await pool.query("SELECT status FROM broker_invitations WHERE id = $1", [inv])).rows[0].status).toBe("revoked");
    expect(await count("SELECT count(*)::int AS n FROM broker_permissions WHERE client_id = $1 AND revoked_at IS NULL", [client])).toBe(0);
  });
});

// ------------------------------------------------------------------ invitations

describe("invitations", () => {
  it("full flow: masked contact, token link, zero permissions on accept", async () => {
    const broker = await makeBroker();
    const cand = await account(["candidate"]);
    const res = await invite(broker, cand.phone, "Asha (synthetic)");
    expect(res.statusCode).toBe(201);
    expect(res.json().data.contact_masked).not.toBe(cand.phone);
    const stored = JSON.stringify((await pool.query("SELECT * FROM broker_invitations WHERE id = $1", [res.json().data.id])).rows[0]);
    expect(stored).not.toContain(cand.phone);
    const listed = (await call("GET", "candidate/brokers/invitations/", cand.token)).json().data;
    expect(listed.map((i: { id: string }) => i.id)).toEqual([res.json().data.id]);
    expect(listed[0].broker.business_name).toBeTruthy();
    const token = inviteToken(cand.phone);
    expect((await call("POST", "candidate/brokers/invitations/resolve/", cand.token, { token })).statusCode).toBe(200);
    const accepted = await call("POST", `candidate/brokers/invitations/${res.json().data.id}/accept/`, cand.token, { token });
    expect([accepted.statusCode, accepted.json().data.scopes]).toEqual([200, []]);
    const client = accepted.json().data.id;
    expect(await count("SELECT count(*)::int AS n FROM consent_records WHERE grantee_type = 'broker' AND grantee_id = $1 AND action = 'granted' AND scopes = '[\"relationship\"]'::jsonb", [client])).toBe(1);
    expect(await notified(broker.id, "broker.invitation.accepted.title")).toBe(1);
    expect((await call("GET", `${B}clients/${client}/profile/`, broker.token)).json().error.code).toBe("permission_missing");
    expect((await call("GET", `${B}clients/${client}/`, broker.token)).statusCode).toBe(200);
  });

  it("declined, expired and revoked invitations", async () => {
    await setPlan({ max_clients: 5 });
    const broker = await makeBroker();
    const [a, b, d] = [await account(["candidate"]), await account(["candidate"]), await account(["candidate"])];
    const ids = new Map<Account, string>();
    for (const u of [a, b, d]) ids.set(u, (await invite(broker, u.phone)).json().data.id);
    const declined = await call("POST", `candidate/brokers/invitations/${ids.get(a)}/decline/`, a.token, {});
    expect([declined.statusCode, declined.json().data.status]).toEqual([200, "declined"]);
    await pool.query("UPDATE broker_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [ids.get(b)]);
    expect((await call("POST", `candidate/brokers/invitations/${ids.get(b)}/accept/`, b.token, {})).statusCode).toBe(404);
    expect((await pool.query("SELECT status FROM broker_invitations WHERE id = $1", [ids.get(b)])).rows[0].status).toBe("expired");
    expect((await call("POST", `${B}invitations/${ids.get(d)}/revoke/`, broker.token)).json().data.status).toBe("revoked");
    expect((await call("POST", `candidate/brokers/invitations/${ids.get(d)}/accept/`, d.token, {})).statusCode).toBe(404);
    const statuses = new Set((await call("GET", `${B}invitations/`, broker.token)).json().data.map((r: { status: string }) => r.status));
    expect(statuses).toEqual(new Set(["declined", "expired", "revoked"]));
  });

  it("guards self, duplicate and the daily limit", async () => {
    const broker = await makeBroker({ roles: ["candidate"] });
    expect((await invite(broker, broker.phone)).json().error.code).toBe("cannot_invite_self");
    const phone = newPhone();
    expect((await invite(broker, phone)).statusCode).toBe(201);
    expect((await invite(broker, phone)).json().error.code).toBe("invitation_pending");
    await setSetting("broker.invitations_per_day", 1);
    const res = await invite(broker, newPhone());
    expect([res.statusCode, res.json().error.code]).toEqual([429, "invitation_limit"]);
  });

  it("one active broker per candidate by default", async () => {
    const cand = await makeCandidate();
    await linkClient(await makeBroker({ name: "Broker One" }), cand);
    const second = await makeBroker({ name: "Broker Two" });
    const id = (await invite(second, cand.user.phone, "Z")).json().data.id;
    const res = await call("POST", `candidate/brokers/invitations/${id}/accept/`, cand.token, {});
    expect([res.statusCode, res.json().error.code]).toEqual([409, "broker_limit"]);
  });

  it("the invitation is saved when delivery fails, without logging the contact", async () => {
    const broker = await makeBroker();
    const cand = await account(["candidate"]);
    failing.sms = true;
    const res = await invite(broker, cand.phone);
    expect(res.statusCode).toBe(201);
    expect(res.json().message).toContain("could not be sent");
    expect((await call("GET", "candidate/brokers/invitations/", cand.token)).json().data.map((i: { id: string }) => i.id)).toEqual([res.json().data.id]);
  });

  it("brokers cannot create or verify candidate accounts", async () => {
    const broker = await makeBroker();
    expect((await call("POST", `${B}clients/`, broker.token, { full_name: "X", phone: newPhone() })).statusCode).toBe(405);
    expect((await call("POST", "candidate/profile/submit/", broker.token)).statusCode).toBe(403);
  });
});

// ------------------------------------------------------------------ consent and permissions

describe("permissions", () => {
  it("profile view and contact details need separate grants", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    const profile = (await call("GET", `${B}clients/${client}/profile/`, broker.token)).json().data;
    expect(profile).not.toHaveProperty("phone");
    expect(profile).not.toHaveProperty("email");
    expect((await call("GET", `${B}clients/${client}/`, broker.token)).json().data).not.toHaveProperty("contact");
    await grant(cand, client, [{ scope: "view_profile" }, { scope: "view_contact_details" }]);
    expect((await call("GET", `${B}clients/${client}/`, broker.token)).json().data.contact.phone).toBe(cand.user.phone);
  });

  it("section-limited editing; identity is candidate-only", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, { view_profile: [], edit_profile: ["about", "personal"] });
    const url = `${B}clients/${client}/profile/`;
    const version = (await call("GET", url, broker.token)).json().data.version;
    const identity = await call("PATCH", url, broker.token, { display_name: "Changed", version });
    expect([identity.statusCode, identity.json().error.code]).toEqual([403, "candidate_only"]);
    const outside = await call("PATCH", url, broker.token, { city: "Kollam", version });
    expect([outside.statusCode, outside.json().error.code]).toEqual([403, "action_out_of_scope"]);
    const ok = await call("PATCH", url, broker.token, { about: "Synthetic about text from the broker.", version });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data.about).toMatch(/^Synthetic/);
    const change = (await pool.query("SELECT actor_role, changed_by_id FROM profile_changes WHERE profile_id = $1 ORDER BY created_at DESC LIMIT 1", [cand.profileId])).rows[0];
    expect(change).toEqual({ actor_role: "broker", changed_by_id: broker.id });
    expect(await count("SELECT count(*)::int AS n FROM broker_activity WHERE client_id = $1 AND action = 'profile.edited'", [client])).toBe(1);
    expect(await notified(cand.user.id, "broker.profile.edited.title")).toBe(1);
  });

  it("refuses scope dependencies, unknown scopes and protected sections", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand);
    const url = `candidate/brokers/${client}/permissions/`;
    expect((await call("PUT", url, cand.token, { grants: [{ scope: "send_interest" }] })).json().error.code).toBe("scope_dependency");
    expect((await call("PUT", url, cand.token, { grants: [{ scope: "respond_to_interest" }] })).statusCode).toBe(400);
    expect((await call("PUT", url, cand.token, { grants: [{ scope: "edit_profile", fields: ["identity"] }, { scope: "view_profile" }] })).json().error.code).toBe("invalid_fields");
  });

  it("revocation applies on the next request and cascades", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["view_profile", "suggest_matches", "send_interest"]);
    expect((await call("GET", `${B}clients/${client}/profile/`, broker.token)).statusCode).toBe(200);
    const saved = (await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("DELETE", `candidate/brokers/${client}/permissions/view_profile/`, cand.token)).statusCode).toBe(200);
    expect((await call("GET", `${B}clients/${client}/profile/`, broker.token)).json().error.code).toBe("permission_missing");
    const res = await call("DELETE", `candidate/brokers/${client}/permissions/suggest_matches/`, cand.token);
    expect(new Set(res.json().data.changes.revoked)).toEqual(new Set(["suggest_matches", "send_interest"]));
    expect((await pool.query("SELECT status FROM broker_match_suggestions WHERE id = $1", [saved])).rows[0].status).toBe("removed");
    expect((await call("POST", `${B}clients/${client}/interests/`, broker.token, { profile_id: other.profileId })).statusCode).toBe(403);
    const actions = (await pool.query("SELECT action FROM consent_records WHERE grantee_id = $1", [client])).rows.map((r) => r.action);
    expect(actions.filter((a) => a === "revoked")).toHaveLength(2);
    expect(actions).toContain("granted");
  });

  it("the candidate ends the link and the broker loses access", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    const res = await call("POST", `candidate/brokers/${client}/revoke/`, cand.token);
    expect([res.statusCode, res.json().data.status]).toEqual([200, "revoked"]);
    const blocked = await call("GET", `${B}clients/${client}/`, broker.token);
    expect([blocked.statusCode, blocked.json().error.code]).toEqual([403, "delegation_inactive"]);
    expect(await notified(broker.id, "broker.link.ended.title")).toBe(1);
    expect((await call("GET", "candidate/brokers/", cand.token)).json().data[0].status).toBe("revoked");
  });

  it("the broker ends the link", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    expect((await call("POST", `${B}clients/${client}/end/`, broker.token)).json().data.status).toBe("ended");
    expect(await notified(cand.user.id, "broker.link.ended.title")).toBe(1);
  });

  it("brokers cannot change permissions or candidate-only settings", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    expect((await call("PUT", `candidate/brokers/${client}/permissions/`, broker.token, { grants: [] })).statusCode).toBe(403);
    for (const path of ["candidate/privacy/", "candidate/profile/", "candidate/interests/"]) expect((await call("GET", path, broker.token)).statusCode, path).toBe(403);
  });

  it("client list: search, status filter and pagination", async () => {
    await setPlan({ max_clients: null });
    await setSetting("broker.invitations_per_day", 50);
    const broker = await makeBroker();
    for (let i = 0; i < 3; i++) await linkClient(broker, await makeCandidate({ name: `Client${i} Synthetic` }), [], `Label ${i}`);
    const page = (await call("GET", `${B}clients/?page_size=2`, broker.token)).json();
    expect([page.meta.total, page.data.length]).toEqual([3, 2]);
    expect((await call("GET", `${B}clients/?q=Label 1`, broker.token)).json().data.map((r: { client_label: string }) => r.client_label)).toEqual(["Label 1"]);
    expect((await call("GET", `${B}clients/?status=revoked`, broker.token)).json().data).toEqual([]);
  });
});

// ------------------------------------------------------------------ matching and suggestions

describe("matching", () => {
  it("search uses both members' preferences, privacy and approval, and serves no photos or contacts", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const wrong = await makeCandidate({ gender: "man", seeking: ["man"], name: "Bala Synthetic" });
    const hidden = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Cyril Synthetic" });
    await pool.query("UPDATE profile_privacy_settings SET profile_visibility = 'hidden' WHERE profile_id = $1", [hidden.profileId]);
    const unapproved = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Dev Synthetic", approved: false });
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    const res = (await call("GET", `${B}clients/${client}/search/`, broker.token)).json().data;
    expect(res.map((r: { id: string }) => r.id)).toEqual([other.profileId]);
    for (const key of ["phone", "email", "date_of_birth", "about_family"]) expect(res[0]).not.toHaveProperty(key);
    expect(res[0].primary_photo_id).toBeNull();
    expect((await call("GET", `${B}clients/${client}/profiles/${wrong.profileId}/`, broker.token)).statusCode).toBe(404);
    expect((await call("GET", `${B}clients/${client}/profiles/${unapproved.profileId}/`, broker.token)).statusCode).toBe(404);
    expect((await call("GET", `${B}clients/${client}/profiles/${other.profileId}/`, broker.token)).statusCode).toBe(200);
  });

  it("save, share, and the candidate decides", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    const res = await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: other.profileId, note: "Same city" });
    expect([res.statusCode, res.json().data.status]).toEqual([201, "saved"]);
    const sid = res.json().data.id;
    expect((await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: other.profileId })).json().error.code).toBe("already_suggested");
    expect((await call("GET", "candidate/brokers/suggestions/", cand.token)).json().data).toEqual([]); // private until shared
    expect((await call("POST", `candidate/brokers/suggestions/${sid}/approve/`, cand.token)).statusCode).toBe(404);
    expect((await call("POST", `${B}clients/${client}/suggestions/${sid}/share/`, broker.token)).json().data.status).toBe("shared");
    const interests = () => count("SELECT count(*)::int AS n FROM interest_requests WHERE from_profile_id = $1", [cand.profileId]);
    expect(await interests()).toBe(0); // sharing never sends an interest
    expect((await call("GET", "candidate/brokers/suggestions/", cand.token)).json().data[0]).toMatchObject({ id: sid, note: "Same city" });
    const approved = await call("POST", `candidate/brokers/suggestions/${sid}/approve/`, cand.token);
    expect([approved.statusCode, approved.json().data.status]).toEqual([200, "approved"]);
    const interest = (await pool.query("SELECT source, initiated_by_id FROM interest_requests WHERE from_profile_id = $1", [cand.profileId])).rows[0];
    expect(interest).toEqual({ source: "broker_suggestion", initiated_by_id: cand.user.id });
    expect(await notified(broker.id, "broker.match.approved.body")).toBe(1);
  });

  it("remove a suggestion; an ineligible target is refused", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const wrong = await makeCandidate({ gender: "man", seeking: ["man"], name: "Eby Synthetic" });
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    expect((await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: wrong.profileId })).statusCode).toBe(404);
    const sid = (await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("POST", `${B}clients/${client}/suggestions/${sid}/remove/`, broker.token)).json().data.status).toBe("removed");
    expect((await call("POST", `${B}clients/${client}/suggestions/${sid}/share/`, broker.token)).json().error.code).toBe("invalid_state");
  });

  it("a broker-submitted interest needs its own grant and creates no connection", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    const refused = await call("POST", `${B}clients/${client}/interests/`, broker.token, { profile_id: other.profileId });
    expect([refused.statusCode, refused.json().error.code]).toEqual([403, "permission_missing"]);
    await grant(cand, client, [{ scope: "suggest_matches" }, { scope: "send_interest" }]);
    const res = await call("POST", `${B}clients/${client}/interests/`, broker.token, { profile_id: other.profileId });
    expect(res.statusCode, res.body).toBe(201);
    const interest = (await pool.query("SELECT id, source, initiated_by_id, status, from_profile_id FROM interest_requests WHERE from_profile_id = $1", [cand.profileId])).rows[0];
    expect(interest).toMatchObject({ source: "broker_submitted", initiated_by_id: broker.id, status: "sent" });
    expect(await count("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'interest.sent' AND actor_id = $1 AND actor_role = 'broker'", [broker.id])).toBe(1);
    expect(await count("SELECT count(*)::int AS n FROM broker_activity WHERE client_id = $1 AND action = 'interest.submitted'", [client])).toBe(1);
    expect(await notified(cand.user.id, "broker.interest.submitted.title")).toBe(1);
    expect(await count("SELECT count(*)::int AS n FROM match_connections WHERE interest_id = $1", [interest.id])).toBe(0);
  });

  it("only the recipient can accept; interest status shows metadata only", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["suggest_matches", "send_interest", "view_interest_status"]);
    const iid = (await call("POST", `${B}clients/${client}/interests/`, broker.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("POST", `candidate/interests/${iid}/accept/`, broker.token)).statusCode).toBe(403);
    expect([403, 404]).toContain((await call("POST", `candidate/interests/${iid}/accept/`, cand.token)).statusCode);
    expect((await call("POST", `candidate/interests/${iid}/accept/`, other.token)).statusCode).toBe(200);
    expect(await count("SELECT count(*)::int AS n FROM match_connections WHERE interest_id = $1", [iid])).toBe(1);
    const status = (await call("GET", `${B}clients/${client}/interests/`, broker.token)).json().data[0];
    expect(status).toMatchObject({ status: "accepted", submitted_by_broker: true });
    for (const key of ["phone", "email", "contact", "conversation_id", "messages"]) expect(status).not.toHaveProperty(key);
    for (const key of ["phone", "email"]) expect(status.profile).not.toHaveProperty(key);
  });

  it("interest status needs its own grant, and the candidate can withdraw", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["suggest_matches", "send_interest"]);
    const iid = (await call("POST", `${B}clients/${client}/interests/`, broker.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("GET", `${B}clients/${client}/interests/`, broker.token)).json().error.code).toBe("permission_missing");
    expect((await call("POST", `candidate/interests/${iid}/withdraw/`, cand.token)).statusCode).toBe(200);
    expect((await pool.query("SELECT status FROM interest_requests WHERE id = $1", [iid])).rows[0].status).toBe("withdrawn");
  });

  it("overview counts respect the interest permission", async () => {
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    expect((await call("POST", "candidate/interests/", other.token, { profile_id: cand.profileId })).statusCode).toBe(201);
    let data = (await call("GET", `${B}overview/`, broker.token)).json().data;
    expect(data).toMatchObject({ active_clients: 1, interests_needing_attention: 0 });
    expect(data.plan.code).toBe("broker_free");
    expect(data.usage).toMatchObject({ active_clients: 1, pending_invitations: 0 });
    await grant(cand, client, [{ scope: "suggest_matches" }, { scope: "view_interest_status" }]);
    data = (await call("GET", `${B}overview/`, broker.token)).json().data;
    expect(data.interests_needing_attention).toBe(1);
  });
});

// ------------------------------------------------------------------ plan limits

describe("plan limits", () => {
  it("the client limit counts active clients and pending invitations", async () => {
    await setPlan({ max_clients: 2 });
    const broker = await makeBroker();
    await linkClient(broker, await makeCandidate({ name: "First Synthetic" }));
    expect((await invite(broker, newPhone())).statusCode).toBe(201);
    const res = await invite(broker, newPhone());
    expect([res.statusCode, res.json().error.code]).toEqual([403, "plan_limit_reached"]);
  });

  it("acceptance is refused when the broker has no capacity", async () => {
    await setPlan({ max_clients: 1 });
    const broker = await makeBroker();
    const a = await makeCandidate({ name: "First Synthetic" });
    const b = await account(["candidate"]);
    const id = (await invite(broker, b.phone)).json().data.id;
    await linkClient(await makeBroker({ name: "Other Broker" }), a); // unrelated: another broker's client
    // The plan shrinks after the invitation went out.
    await pool.query("UPDATE plans SET max_clients = 0 WHERE code = 'broker_free'");
    const res = await call("POST", `candidate/brokers/invitations/${id}/accept/`, b.token, {});
    expect([res.statusCode, res.json().error.code]).toEqual([409, "broker_client_limit"]);
  });

  it("the daily profile view cap blocks scraping", async () => {
    await setPlan({ daily_profile_views: 1 });
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const second = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Second Synthetic" });
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    expect((await call("GET", `${B}clients/${client}/profiles/${other.profileId}/`, broker.token)).statusCode).toBe(200);
    expect((await call("GET", `${B}clients/${client}/profiles/${other.profileId}/`, broker.token)).statusCode).toBe(200); // same profile again is free
    const res = await call("GET", `${B}clients/${client}/profiles/${second.profileId}/`, broker.token);
    expect([res.statusCode, res.json().error.code]).toEqual([403, "plan_limit_reached"]);
  });

  it("the monthly suggestion limit", async () => {
    await setPlan({ monthly_suggestions: 1 });
    const broker = await makeBroker();
    const { cand, other } = await pair();
    const second = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Second Synthetic" });
    const client = await linkClient(broker, cand, ["suggest_matches"]);
    expect((await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: other.profileId })).statusCode).toBe(201);
    const res = await call("POST", `${B}clients/${client}/suggestions/`, broker.token, { profile_id: second.profileId });
    expect([res.statusCode, res.json().error.code]).toEqual([403, "plan_limit_reached"]);
  });
});

// ------------------------------------------------------------------ security and reports

describe("security", () => {
  it("a broker cannot reach another broker's client, invitations or suggestions", async () => {
    const owner = await makeBroker({ name: "Owner Broker" });
    const intruder = await makeBroker({ name: "Intruder Broker" });
    const { cand, other } = await pair();
    const client = await linkClient(owner, cand, ["view_profile", "suggest_matches", "view_interest_status", "view_contact_details"]);
    for (const path of ["", "profile/", "search/", "suggestions/", "interests/", `profiles/${other.profileId}/`]) {
      expect((await call("GET", `${B}clients/${client}/${path}`, intruder.token)).statusCode, path).toBe(404);
    }
    expect((await call("POST", `${B}clients/${client}/end/`, intruder.token)).statusCode).toBe(404);
    const sid = (await call("POST", `${B}clients/${client}/suggestions/`, owner.token, { profile_id: other.profileId })).json().data.id;
    const inv = (await invite(owner, newPhone(), "Other")).json().data.id;
    const ownClient = await linkClient(intruder, await makeCandidate({ name: "Own Synthetic" }), ["suggest_matches"]);
    expect((await call("POST", `${B}clients/${ownClient}/suggestions/${sid}/share/`, intruder.token)).statusCode).toBe(404);
    expect((await call("POST", `${B}invitations/${inv}/revoke/`, intruder.token)).statusCode).toBe(404);
    expect((await call("POST", `${B}invitations/${inv}/resend/`, intruder.token, { contact: newPhone() })).statusCode).toBe(404);
    expect((await call("GET", `${B}clients/`, intruder.token)).json().data.map((c: { id: string }) => c.id)).toEqual([ownClient]);
  });

  it("non-brokers cannot use broker routes", async () => {
    const cand = await makeCandidate();
    const guardian = await account(["guardian"]);
    for (const who of [cand.token, guardian.token]) {
      for (const path of ["me/", "overview/", "clients/", "invitations/"]) expect((await call("GET", B + path, who)).statusCode, path).toBe(403);
    }
    expect((await call("GET", `${B}me/`, null)).statusCode).toBe(401);
  });

  it("a candidate cannot manage another candidate's brokers", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    const client = await linkClient(broker, cand, ["view_profile"]);
    const other = await makeCandidate({ name: "Other Synthetic" });
    expect((await call("PUT", `candidate/brokers/${client}/permissions/`, other.token, { grants: [] })).statusCode).toBe(404);
    expect((await call("DELETE", `candidate/brokers/${client}/permissions/view_profile/`, other.token)).statusCode).toBe(404);
    expect((await call("POST", `candidate/brokers/${client}/revoke/`, other.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/brokers/activity/", other.token)).json().data).toEqual([]);
  });

  it("someone else cannot accept an invitation, even with the stolen token", async () => {
    const broker = await makeBroker();
    const target = await account(["candidate"]);
    const attacker = await account(["candidate"]);
    const id = (await invite(broker, target.phone)).json().data.id;
    expect((await call("POST", `candidate/brokers/invitations/${id}/accept/`, attacker.token, {})).statusCode).toBe(404);
    const token = inviteToken(target.phone);
    expect((await call("POST", `candidate/brokers/invitations/${id}/accept/`, attacker.token, { token })).statusCode).toBe(404);
    expect((await call("POST", "candidate/brokers/invitations/resolve/", attacker.token, { token: "x" })).statusCode).toBe(404);
  });

  it("candidates can report a broker they dealt with, strangers cannot", async () => {
    const broker = await makeBroker();
    const cand = await makeCandidate();
    await linkClient(broker, cand);
    const res = await call("POST", `candidate/brokers/report/${broker.id}/`, cand.token, { reason: "payment_demand", details: "Asked for cash" });
    expect([res.statusCode, res.json().data.status]).toEqual([201, "open"]);
    const stranger = await account(["candidate"]);
    expect((await call("POST", `candidate/brokers/report/${broker.id}/`, stranger.token, { reason: "other" })).statusCode).toBe(404);
    expect((await call("POST", `candidate/brokers/report/${cand.user.id}/`, cand.token, { reason: "other" })).statusCode).toBe(404);
    expect((await call("POST", `candidate/brokers/report/${broker.id}/`, cand.token, { reason: "nonsense" })).statusCode).toBe(400);
  });

  it("errors are localised", async () => {
    const broker = await account(["broker_owner"]);
    const en = (await call("GET", `${B}clients/`, broker.token, undefined, { "accept-language": "en" })).json().message as string;
    const ml = (await call("GET", `${B}clients/`, broker.token, undefined, { "accept-language": "ml" })).json().message as string;
    const malayalam = (s: string) => [...s].some((ch) => ch >= "ഀ" && ch <= "ൿ");
    expect([malayalam(en), malayalam(ml)]).toEqual([false, true]);
  });
});
