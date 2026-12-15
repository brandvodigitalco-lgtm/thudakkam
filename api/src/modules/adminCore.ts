/**
 * Admin API: dashboard, audit log, reference data, translations, CMS pages and platform settings.
 * Port of backend/core/admin_api.py and the validation in backend/core/platform_settings.py.
 * Every change is validated on the server, needs the matching admin permission and is audited.
 * No secret, credential or infrastructure value is a platform setting, so none can be shown here.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";
import { isSupportedCountry } from "libphonenumber-js/max";

import { route } from "../app.js";
import { requireAdmin, type AdminContext } from "../auth/permissions.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, notFound, ValidationError, type FieldErrors } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { clearSettingsCache, DEFAULTS, getSetting, type SettingKey } from "../core/settings.js";
import { choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";

const SLUG = /^[-a-zA-Z0-9_]+$/;
const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === "23505";

function reasonFields(body: unknown): { reason_code: string; reason_text: string } {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  return parse(
    { reason_code: string({ max: 60, required: false }), reason_text: string({ max: 2000, required: false, allowBlank: true }) },
    Object.fromEntries(["reason_code", "reason_text"].filter((k) => Object.prototype.hasOwnProperty.call(input, k)).map((k) => [k, input[k]])),
  );
}

function idParam(request: FastifyRequest, name = "id"): string {
  const id = (request.params as Record<string, string>)[name] ?? "";
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

function bodyObject(body: unknown): Record<string, unknown> {
  if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body))) {
    throw new ValidationError({ non_field_errors: ["Invalid data. Expected a dictionary, but got list."] });
  }
  return (body ?? {}) as Record<string, unknown>;
}

// ------------------------------------------------------------------ dashboard

const countOf = async (sql: string, params: unknown[] = []) => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM ${sql}`, params))!.n;

async function grouped(sql: string): Promise<Record<string, number>> {
  const rows = await query<{ k: string; n: number }>(pool, sql);
  return Object.fromEntries(rows.map((r) => [r.k, r.n]));
}

async function dashboard(admin: AdminContext) {
  const byStatus = await grouped("SELECT status AS k, count(*)::int AS n FROM users GROUP BY status");
  const byRole = await grouped(
    "SELECT r.code AS k, count(*)::int AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.revoked_at IS NULL GROUP BY r.code",
  );
  const profiles = await grouped("SELECT status AS k, count(*)::int AS n FROM candidate_profiles GROUP BY status");
  const data: Record<string, unknown> = {
    users_total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    users_by_status: byStatus,
    users_by_role: byRole,
    members: { candidates: byRole.candidate ?? 0, guardians: byRole.guardian ?? 0, brokers: byRole.broker_owner ?? 0 },
    accounts: Object.fromEntries(["active", "suspended", "deactivated", "deleted"].map((k) => [k, byStatus[k] ?? 0])),
    profiles_by_status: profiles,
    queues: {
      profiles_pending: profiles.submitted ?? 0,
      photos_pending: await countOf("profile_photos WHERE moderation_status = 'pending'"),
      verification_pending: await countOf("verification_cases WHERE status = 'pending'"),
      verification_unassigned: await countOf("verification_cases WHERE status = 'pending' AND assigned_to_id IS NULL"),
      reports_open: await countOf("reports WHERE status IN ('open', 'under_review')"),
      broker_reports_open: await countOf("broker_reports WHERE status IN ('open', 'reviewing')"),
      broker_applications_pending: await countOf("broker_profiles WHERE status = 'pending' AND submitted_at IS NOT NULL"),
      support_unresolved: await countOf("support_cases WHERE status IN ('open', 'in_progress', 'waiting_on_user')"),
      support_unassigned: await countOf("support_cases WHERE status IN ('open', 'in_progress', 'waiting_on_user') AND assigned_to_id IS NULL"),
      deletion_requests_pending: await countOf("account_deletion_requests WHERE status = 'pending'"),
    },
    rejected: {
      profiles: profiles.rejected ?? 0,
      verification: await countOf("verification_cases WHERE status = 'rejected'"),
      brokers: await countOf("broker_profiles WHERE status = 'rejected'"),
    },
    subscriptions: {
      active_paid: await countOf("subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.status = 'active' AND NOT p.is_free"),
      pending: await countOf("subscriptions WHERE status = 'pending'"),
    },
    exceptions: {
      payments_failed_30d: await countOf("payment_orders WHERE status = 'failed' AND updated_at >= now() - interval '30 days'"),
      payments_stuck_pending_24h: await countOf("payment_orders WHERE status = 'pending' AND created_at < now() - interval '24 hours'"),
      notification_failures_7d: await countOf("notifications WHERE created_at >= now() - interval '7 days' AND failed_channels <> '[]'::jsonb"),
    },
    registrations_last_7_days: await countOf("users WHERE created_at >= now() - interval '7 days'"),
    registrations_last_30_days: await countOf("users WHERE created_at >= now() - interval '30 days'"),
    generated_at: new Date(),
  };
  // Recent admin actions only for admins who may read the audit log.
  if (admin.permissions.has("audit.view")) {
    data.recent_admin_actions = await query(
      pool,
      `SELECT a.action, u.full_name AS actor, a.target_type, a.target_id, a.occurred_at
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.action LIKE 'admin.%' OR a.actor_role ~ '(moderator|verification_officer|support_admin|finance_admin|super_admin)'
        ORDER BY a.occurred_at DESC LIMIT 10`,
    );
  }
  return data;
}

// ------------------------------------------------------------------ reference data

type FieldKind = { type: "text"; max: number; required?: boolean } | { type: "int"; max: number; required?: boolean } | { type: "bool" } | { type: "fk"; table: string; nullable: boolean } | { type: "choice"; choices: readonly string[] };

interface ReferenceSpec {
  table: string;
  /** Django model label, kept as the audit target type. */
  label: string;
  /** Output columns after id, name_en, name_ml, is_active, sort_order (FKs as `<name>_id AS <name>`). */
  fields: Record<string, FieldKind>;
  orderBy: string;
}

const NAME_FIELDS: Record<string, FieldKind> = {
  name_en: { type: "text", max: 150, required: true },
  name_ml: { type: "text", max: 150 },
  is_active: { type: "bool" },
  sort_order: { type: "int", max: 2147483647 },
};

const BY_NAME = "sort_order, name_en, id";
const REFERENCE: Record<string, ReferenceSpec> = {
  countries: {
    table: "countries", label: "core.country",
    fields: { iso2: { type: "text", max: 2, required: true }, dial_code: { type: "text", max: 6 }, default_currency: { type: "text", max: 3 } },
    orderBy: BY_NAME,
  },
  locations: {
    table: "locations", label: "core.location",
    fields: {
      country: { type: "fk", table: "countries", nullable: false },
      parent: { type: "fk", table: "locations", nullable: true },
      type: { type: "choice", choices: ["state", "district", "city"] },
      code: { type: "text", max: 40 },
    },
    orderBy: BY_NAME,
  },
  languages: { table: "languages", label: "core.language", fields: { code: { type: "text", max: 12, required: true } }, orderBy: BY_NAME },
  religions: { table: "religions", label: "core.religion", fields: { code: { type: "text", max: 40, required: true } }, orderBy: BY_NAME },
  communities: {
    table: "communities", label: "core.community",
    fields: { religion: { type: "fk", table: "religions", nullable: true }, code: { type: "text", max: 60, required: true } },
    orderBy: BY_NAME,
  },
  "sub-communities": {
    table: "sub_communities", label: "core.subcommunity",
    fields: { community: { type: "fk", table: "communities", nullable: false }, code: { type: "text", max: 60, required: true } },
    orderBy: BY_NAME,
  },
  nakshatras: { table: "nakshatras", label: "core.nakshatra", fields: { code: { type: "text", max: 40, required: true }, number: { type: "int", max: 32767, required: true } }, orderBy: "number, id" },
  rashis: { table: "rashis", label: "core.rashi", fields: { code: { type: "text", max: 40, required: true }, number: { type: "int", max: 32767, required: true } }, orderBy: "number, id" },
};

function referenceSpec(request: FastifyRequest): [string, ReferenceSpec] {
  const kind = (request.params as { kind: string }).kind;
  const spec = Object.prototype.hasOwnProperty.call(REFERENCE, kind) ? REFERENCE[kind] : undefined;
  if (!spec) throw notFound();
  return [kind, spec];
}

const column = (name: string, kind: FieldKind) => (kind.type === "fk" ? `${name}_id` : name);
const selectList = (spec: ReferenceSpec) =>
  ["id", "name_en", "name_ml", "is_active", "sort_order", ...Object.entries(spec.fields).map(([name, kind]) => (kind.type === "fk" ? `${name}_id AS ${name}` : name))].join(", ");

/** Validate the fields present in `input` (all required ones too when creating). */
async function cleanReference(db: Db, spec: ReferenceSpec, input: Record<string, unknown>, creating: boolean): Promise<Record<string, unknown>> {
  const fields = { ...NAME_FIELDS, ...spec.fields };
  const out: Record<string, unknown> = {};
  const errors: FieldErrors = {};
  for (const [name, kind] of Object.entries(fields)) {
    const present = Object.prototype.hasOwnProperty.call(input, name);
    const value = input[name];
    const required = kind.type === "fk" ? !kind.nullable : kind.type === "choice" || ("required" in kind && kind.required === true);
    if (!present) {
      if (creating && required) errors[name] = ["This field is required."];
      continue;
    }
    const problem = await (async (): Promise<string | null> => {
      switch (kind.type) {
        case "text": {
          if (value === null) return "This field may not be null.";
          if (typeof value !== "string" && typeof value !== "number") return "Not a valid string.";
          const text = String(value).trim();
          if (!text && kind.required) return "This field may not be blank.";
          if (text.length > kind.max) return `Ensure this field has no more than ${kind.max} characters.`;
          out[name] = text;
          return null;
        }
        case "int": {
          const n = typeof value === "number" ? value : typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : NaN;
          if (value === null || typeof value === "boolean" || !Number.isInteger(n)) return "A valid integer is required.";
          if (n < 0) return "Ensure this value is greater than or equal to 0.";
          if (n > kind.max) return `Ensure this value is less than or equal to ${kind.max}.`;
          out[name] = n;
          return null;
        }
        case "bool": {
          if (value === true || value === "true" || value === 1) out[name] = true;
          else if (value === false || value === "false" || value === 0) out[name] = false;
          else return "Must be a valid boolean.";
          return null;
        }
        case "choice": {
          if (typeof value !== "string" || !kind.choices.includes(value)) return `"${String(value)}" is not a valid choice.`;
          out[name] = value;
          return null;
        }
        case "fk": {
          if (value === null || value === "") {
            if (!kind.nullable) return "This field may not be null.";
            out[name] = null;
            return null;
          }
          if (typeof value !== "string" || !isUuid(value)) return "Must be a valid UUID.";
          const exists = await one(db, `SELECT 1 FROM ${kind.table} WHERE id = $1`, [value]);
          if (!exists) return `Invalid pk "${value}" - object does not exist.`;
          out[name] = value.toLowerCase();
          return null;
        }
      }
    })();
    if (problem) errors[name] = [problem];
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}

async function referenceRow(db: Db, spec: ReferenceSpec, id: string) {
  return one<Record<string, unknown>>(db, `SELECT ${selectList(spec)} FROM ${spec.table} WHERE id = $1`, [id]);
}

const duplicateReference = () => new ValidationError({ non_field_errors: ["An entry with these details already exists."] });

// ------------------------------------------------------------------ translations and CMS

/** Notification texts are edited only on the Notifications page (placeholder checks, locked templates). */
const RESERVED_NAMESPACES = new Set(["notifications"]);
const TRANSLATION_SELECT = "SELECT id, namespace, key, value_en, value_ml, updated_at FROM translation_strings";
const CMS_SELECT = "SELECT id, slug, locale, title, body, status, version, published_at, updated_at FROM cms_pages";

// ------------------------------------------------------------------ platform settings

const SUPER_ADMIN_ONLY_PREFIXES = ["auth.", "billing.", "retention."];
const GROUPS: Record<string, string> = {
  auth: "security",
  i18n: "content",
  brand: "content",
  profile: "profiles",
  photos: "profiles",
  verification: "profiles",
  interests: "matching",
  discovery: "matching",
  recommendations: "matching",
  admin: "security",
  features: "features",
  platform: "platform",
  guardian: "family",
  broker: "brokers",
  moderation: "moderation",
  support: "support",
  notifications: "notifications",
  billing: "billing",
  messaging: "messaging",
  retention: "security",
};
const MAX_TEXT: Record<string, number> = {
  "platform.maintenance_message_en": 300,
  "platform.maintenance_message_ml": 300,
  "billing.tax_label": 30,
  "billing.seller_name": 120,
  "billing.seller_address": 300,
  "billing.seller_tax_id": 30,
};
const ALLOWED_VALUES: Record<string, readonly string[]> = {
  "i18n.default_language": ["en", "ml"],
  "billing.plan_change_timing": ["end_of_period", "immediate"],
  "billing.tax_mode": ["exclusive", "inclusive", "none"],
};
const INT_RANGES: Record<string, [number, number]> = {
  "discovery.recently_viewed_max": [10, 200],
  "discovery.compare_max": [2, 4],
  "recommendations.daily_count": [5, 100],
  "recommendations.min_completeness": [0, 100],
  "recommendations.freshness_days": [1, 365],
  "recommendations.weight_preferences": [0, 100],
  "recommendations.weight_completeness": [0, 100],
  "recommendations.weight_verified": [0, 100],
  "recommendations.weight_activity": [0, 100],
  "recommendations.weight_photo": [0, 100],
  "moderation.appeal_window_days": [7, 365],
  "admin.access_review_inactive_days": [14, 365],
  "billing.order_expiry_minutes": [5, 1440],
  "billing.checkout_attempts_per_10min": [1, 100],
  "billing.grace_period_days": [0, 30],
  "billing.renewal_reminder_days": [0, 30],
  "billing.tax_rate_bp": [0, 10000],
  "billing.financial_year_start_month": [1, 12],
  "messaging.messages_per_minute": [1, 120],
  "messaging.messages_per_day": [10, 5000],
  "messaging.max_length": [100, 2000],
  "account.data_exports_per_day": [1, 20],
  // 0 = off. Upper bound ten years; the lower bound is enforced by MIN_RETENTION_DAYS below.
  "retention.messages_after_connection_end_days": [0, 3650],
  "retention.otp_records_days": [0, 3650],
  "retention.ended_sessions_days": [0, 3650],
  "retention.recently_viewed_days": [0, 3650],
};
const DOCUMENT_TYPES = ["passport", "driving_licence", "voter_id", "pan_card", "aadhaar_masked"];

const isKey = (key: string): key is SettingKey => Object.prototype.hasOwnProperty.call(DEFAULTS, key);
/** A retention period, once switched on, may not be shorter than this (guards against a typo such
 * as 1 instead of 180 deleting every ended conversation's messages the next night). */
const MIN_RETENTION_DAYS: Record<string, number> = {
  "retention.messages_after_connection_end_days": 30,
  "retention.otp_records_days": 1,
  "retention.ended_sessions_days": 7,
  "retention.recently_viewed_days": 7,
};

const groupOf = (key: string) => GROUPS[key.split(".", 1)[0]!] ?? "other";
const superAdminOnly = (key: string) => SUPER_ADMIN_ONLY_PREFIXES.some((p) => key.startsWith(p));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function typeName(value: unknown): "bool" | "int" | "str" | "list" {
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return "int";
  if (typeof value === "string") return "str";
  return "list";
}

/** Same rules as platform_settings.validate(); returns an error message or null. */
export function settingProblem(key: string, value: unknown): string | null {
  if (!isKey(key)) return `Unknown platform setting: ${key}`;
  const expected = typeName(DEFAULTS[key]);
  const ok =
    expected === "bool" ? typeof value === "boolean" : expected === "int" ? typeof value === "number" && Number.isInteger(value) : expected === "str" ? typeof value === "string" : Array.isArray(value);
  if (!ok) return expected === "int" && typeof value === "boolean" ? `${key} must be an integer` : `${key} must be of type ${expected}`;
  if (expected === "int" && (value as number) < 0) return `${key} must not be negative`;
  if (key in ALLOWED_VALUES && !ALLOWED_VALUES[key]!.includes(value as string)) return `${key} must be one of [${ALLOWED_VALUES[key]!.map((v) => `'${v}'`).join(", ")}]`;
  if (key === "auth.allowed_phone_regions") {
    const list = value as unknown[];
    if (!list.length || list.some((r) => typeof r !== "string" || !isSupportedCountry(r))) return "auth.allowed_phone_regions must list valid ISO region codes";
  }
  const range = INT_RANGES[key];
  if (range && ((value as number) < range[0] || (value as number) > range[1])) return `${key} must be between ${range[0]} and ${range[1]}`;
  const minimum = MIN_RETENTION_DAYS[key];
  if (minimum && (value as number) > 0 && (value as number) < minimum) return `${key} must be 0 (keep) or at least ${minimum} days`;
  if (key === "billing.enabled_currencies") {
    const list = value as unknown[];
    if (!list.length || list.some((c) => typeof c !== "string" || !/^[A-Z]{3}$/.test(c))) return "billing.enabled_currencies must list ISO 4217 codes such as INR";
  }
  if (key === "billing.default_market" && !/^[A-Z]{2}$/.test(value as string)) return "billing.default_market must be an ISO country code such as IN";
  if (key === "billing.invoice_prefix" && !/^[A-Z0-9]{1,10}$/.test(value as string)) return "billing.invoice_prefix must be 1-10 capital letters or digits";
  if (key in MAX_TEXT && (value as string).length > MAX_TEXT[key]!) return `${key} must be at most ${MAX_TEXT[key]} characters`;
  if (key === "verification.document_types") {
    const list = value as unknown[];
    if (!list.length || list.some((v) => typeof v !== "string" || !DOCUMENT_TYPES.includes(v)) || new Set(list).size !== list.length) {
      return `verification.document_types must list values from [${DOCUMENT_TYPES.map((v) => `'${v}'`).join(", ")}]`;
    }
  }
  if (key === "profile.gender_options") {
    const list = value as unknown[];
    if (!list.length || list.some((g) => typeof g !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(g) || g.length > 20)) return "profile.gender_options must list short lower-case codes";
  }
  return null;
}

async function currentValues(db: Db = pool): Promise<Record<string, unknown>> {
  const rows = await query<{ key: string; value: unknown }>(db, "SELECT key, value FROM platform_settings");
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, stored.has(key) ? stored.get(key) : DEFAULTS[key as SettingKey]]));
}

async function settingsPayload(admin: AdminContext) {
  const isSuper = admin.user.roles.has("super_admin");
  const values = await currentValues();
  return {
    values,
    defaults: DEFAULTS,
    items: Object.entries(DEFAULTS).map(([key, def]) => ({
      key,
      group: groupOf(key),
      type: typeName(def),
      value: values[key],
      default: def,
      editable: isSuper || !superAdminOnly(key),
      choices: ALLOWED_VALUES[key] ? [...ALLOWED_VALUES[key]!].sort() : null,
    })),
  };
}

/** Validate every value first, then save them together with history and audit entries. */
async function applySettings(
  values: Record<string, unknown>,
  admin: AdminContext,
  reasonCode: string,
  reasonText: string,
  request: FastifyRequest,
  rollbackOf: string | null = null,
): Promise<void> {
  const isSuper = admin.user.roles.has("super_admin");
  const errors: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(values)) {
    if (isKey(key) && superAdminOnly(key) && !isSuper) {
      errors[key] = ["Only a super admin can change this setting."];
      continue;
    }
    const problem = settingProblem(key, value);
    if (problem) errors[key] = [problem];
  }
  if (Object.keys(errors).length) throw new AppError("Please correct the highlighted fields.", "validation_error", 400, { values: errors });
  await transaction(async (db) => {
    for (const [key, value] of Object.entries(values)) {
      const existing = await one<{ value: unknown }>(db, "SELECT value FROM platform_settings WHERE key = $1 FOR UPDATE", [key]);
      const before = existing ? existing.value : DEFAULTS[key as SettingKey];
      if (existing) {
        await query(db, "UPDATE platform_settings SET value = $2, updated_by_id = $3, updated_at = now() WHERE key = $1", [key, JSON.stringify(value), admin.user.id]);
      } else {
        await query(
          db,
          `INSERT INTO platform_settings (id, created_at, updated_at, key, value, description, updated_by_id)
           VALUES ($1, now(), now(), $2, $3, '', $4)`,
          [randomUUID(), key, JSON.stringify(value), admin.user.id],
        );
      }
      if (same(before, value)) continue;
      await query(
        db,
        `INSERT INTO platform_setting_changes (id, created_at, key, before, after, reason_code, reason_text, rollback_of, changed_by_id)
         VALUES ($1, clock_timestamp(), $2, $3, $4, $5, $6, $7, $8)`,
        [randomUUID(), key, JSON.stringify(before), JSON.stringify(value), reasonCode, reasonText, rollbackOf, admin.user.id],
      );
      await audit(
        db,
        rollbackOf ? "admin.setting_rolled_back" : "admin.setting_updated",
        { actorId: admin.user.id, actorRole: admin.role, targetType: "platform_setting", targetId: key, reasonCode, reasonText, before: { value: before }, after: { value } },
        request,
      );
    }
  });
  clearSettingsCache();
}

// ------------------------------------------------------------------ routes

export function registerAdminCore(app: FastifyInstance): void {
  route(app, "GET", "admin/dashboard/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "dashboard.view");
    return { data: await dashboard(admin) };
  });

  route(app, "GET", "admin/audit-logs/", "required", async (request) => {
    await requireAdmin(request.user, "audit.view");
    const p = request.query as Record<string, string | undefined>;
    const where = ["true"];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (p.action) add("a.action = ?", p.action);
    if (p.actor) {
      if (!isUuid(p.actor)) throw new ValidationError({ actor: ["Must be a valid UUID."] });
      add("a.actor_id = ?", p.actor);
    }
    if (p.target_type) add("a.target_type = ?", p.target_type);
    if (p.target_id) add("a.target_id = ?", p.target_id);
    for (const [param, op] of [["since", ">="], ["until", "<="]] as const) {
      const value = p[param];
      if (!value) continue;
      if (Number.isNaN(Date.parse(value))) throw new ValidationError({ [param]: ["Enter a valid date/time."] });
      add(`a.occurred_at ${op} ?`, new Date(value));
    }
    const clause = where.join(" AND ");
    return paginate(
      request,
      () => countOf(`audit_logs a WHERE ${clause}`, params),
      (limit, offset) =>
        query(
          pool,
          `SELECT a.id, a.occurred_at, a.actor_id AS actor, u.full_name AS actor_name, a.actor_role, a.action, a.target_type, a.target_id,
                  a.reason_code, a.reason_text, a.before, a.after, a.ip, a.request_id
             FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
            WHERE ${clause} ORDER BY a.occurred_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`,
          params,
        ),
    );
  });

  // ---- reference data

  route(app, "GET", "admin/reference/:kind/", "required", async (request) => {
    await requireAdmin(request.user, "reference.manage");
    const [, spec] = referenceSpec(request);
    const search = ((request.query as Record<string, string | undefined>).search ?? "").trim();
    const params: unknown[] = [];
    let clause = "true";
    if (search) {
      params.push(search);
      const like = `'%' || replace(replace(replace($1, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      clause = `(name_en ILIKE ${like} OR name_ml ILIKE ${like})`;
    }
    return paginate(
      request,
      () => countOf(`${spec.table} WHERE ${clause}`, params),
      (limit, offset) => query(pool, `SELECT ${selectList(spec)} FROM ${spec.table} WHERE ${clause} ORDER BY ${spec.orderBy} LIMIT ${limit} OFFSET ${offset}`, params),
    );
  });

  route(app, "POST", "admin/reference/:kind/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "reference.manage");
    const [kind, spec] = referenceSpec(request);
    const input = bodyObject(request.body);
    const reason = reasonFields(input);
    const values = await cleanReference(pool, spec, input, true);
    const row = { name_ml: "", is_active: true, sort_order: 1000, ...Object.fromEntries(Object.entries(spec.fields).filter(([, k]) => k.type === "text").map(([n]) => [n, ""])), ...values };
    const id = randomUUID();
    const names = Object.keys(row);
    const columns = names.map((n) => column(n, { ...NAME_FIELDS, ...spec.fields }[n]!));
    try {
      const saved = await transaction(async (db) => {
        await query(
          db,
          `INSERT INTO ${spec.table} (id, created_at, updated_at, ${columns.join(", ")}) VALUES ($1, now(), now(), ${names.map((_, i) => `$${i + 2}`).join(", ")})`,
          [id, ...names.map((n) => row[n as keyof typeof row])],
        );
        const out = (await referenceRow(db, spec, id))!;
        await audit(db, `admin.reference_created.${kind}`, { actorId: admin.user.id, actorRole: admin.role, targetType: spec.label, targetId: id, reasonCode: reason.reason_code || "admin_edit", reasonText: reason.reason_text, after: out }, request);
        return out;
      });
      return { data: saved, message: "Saved.", status: 201 };
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateReference();
      throw error;
    }
  });

  route(app, "PATCH", "admin/reference/:kind/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "reference.manage");
    const [kind, spec] = referenceSpec(request);
    const id = idParam(request);
    const before = await referenceRow(pool, spec, id);
    if (!before) throw notFound();
    const input = bodyObject(request.body);
    const reason = reasonFields(input);
    const values = await cleanReference(pool, spec, input, false);
    const fields = { ...NAME_FIELDS, ...spec.fields };
    try {
      const saved = await transaction(async (db) => {
        const names = Object.keys(values);
        if (names.length) {
          await query(db, `UPDATE ${spec.table} SET ${names.map((n, i) => `${column(n, fields[n]!)} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...names.map((n) => values[n])]);
        }
        const out = (await referenceRow(db, spec, id))!;
        await audit(db, `admin.reference_updated.${kind}`, { actorId: admin.user.id, actorRole: admin.role, targetType: spec.label, targetId: id, reasonCode: reason.reason_code || "admin_edit", reasonText: reason.reason_text, before, after: out }, request);
        return out;
      });
      return { data: saved, message: "Saved." };
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateReference();
      throw error;
    }
  });

  // ---- translations

  route(app, "GET", "admin/translations/", "required", async (request) => {
    await requireAdmin(request.user, "content.manage");
    const p = request.query as Record<string, string | undefined>;
    const where = ["namespace <> ALL($1::text[])"];
    const params: unknown[] = [[...RESERVED_NAMESPACES]];
    if (p.namespace) {
      params.push(p.namespace);
      where.push(`namespace = $${params.length}`);
    }
    const search = (p.search ?? "").trim();
    if (search) {
      params.push(search);
      const like = `'%' || replace(replace(replace($${params.length}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      where.push(`(key ILIKE ${like} OR value_en ILIKE ${like} OR value_ml ILIKE ${like})`);
    }
    if (p.missing_ml === "true") where.push("value_ml = ''");
    const clause = where.join(" AND ");
    return paginate(
      request,
      () => countOf(`translation_strings WHERE ${clause}`, params),
      (limit, offset) => query(pool, `${TRANSLATION_SELECT} WHERE ${clause} ORDER BY namespace, key LIMIT ${limit} OFFSET ${offset}`, params),
    );
  });

  const namespaceRule = (required: boolean) => {
    const base = string({ max: 60, required });
    return (value: unknown, present: boolean) => {
      const out = base(value, present);
      if (RESERVED_NAMESPACES.has(out)) throw new ValidationError({ namespace: ["Edit notification texts on the Notifications page."] });
      return out;
    };
  };
  const duplicateTranslation = () => new ValidationError({ non_field_errors: ["The fields namespace, key must make a unique set."] });

  route(app, "POST", "admin/translations/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "content.manage");
    const body = parse(
      {
        namespace: namespaceRule(true),
        key: string({ max: 120 }),
        value_en: string({ trim: false }),
        value_ml: string({ required: false, allowBlank: true, trim: false }),
        reason_code: string({ max: 60, required: false }),
        reason_text: string({ max: 2000, required: false, allowBlank: true }),
      },
      bodyObject(request.body),
    );
    const id = randomUUID();
    try {
      const row = await transaction(async (db) => {
        await query(
          db,
          `INSERT INTO translation_strings (id, created_at, updated_at, namespace, key, value_en, value_ml, updated_by_id)
           VALUES ($1, now(), now(), $2, $3, $4, $5, $6)`,
          [id, body.namespace, body.key, body.value_en, body.value_ml, admin.user.id],
        );
        await audit(db, "admin.translation_created", { actorId: admin.user.id, actorRole: admin.role, targetType: "core.translationstring", targetId: id, reasonCode: body.reason_code || "admin_edit", reasonText: body.reason_text, after: { key: `${body.namespace}.${body.key}` } }, request);
        return one(db, `${TRANSLATION_SELECT} WHERE id = $1`, [id]);
      });
      return { data: row, status: 201 };
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateTranslation();
      throw error;
    }
  });

  route(app, "PATCH", "admin/translations/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "content.manage");
    const id = idParam(request);
    const current = await one<{ namespace: string; key: string; value_en: string; value_ml: string }>(pool, `${TRANSLATION_SELECT} WHERE id = $1`, [id]);
    if (!current || RESERVED_NAMESPACES.has(current.namespace)) throw notFound();
    const input = bodyObject(request.body);
    const shape = {
      namespace: namespaceRule(true),
      key: string({ max: 120 }),
      value_en: string({ trim: false }),
      value_ml: string({ required: false, allowBlank: true, trim: false }),
    };
    const present = Object.fromEntries(Object.entries(shape).filter(([name]) => Object.prototype.hasOwnProperty.call(input, name)));
    const changes = parse(present, input) as Record<string, string>;
    const reason = reasonFields(input);
    try {
      const row = await transaction(async (db) => {
        const names = Object.keys(changes);
        await query(
          db,
          `UPDATE translation_strings SET ${names.map((n, i) => `${n} = $${i + 3}, `).join("")}updated_by_id = $2, updated_at = now() WHERE id = $1`,
          [id, admin.user.id, ...names.map((n) => changes[n])],
        );
        const after = (await one<{ value_en: string; value_ml: string }>(db, `${TRANSLATION_SELECT} WHERE id = $1`, [id]))!;
        await audit(
          db,
          "admin.translation_updated",
          {
            actorId: admin.user.id,
            actorRole: admin.role,
            targetType: "core.translationstring",
            targetId: id,
            reasonCode: reason.reason_code || "admin_edit",
            reasonText: reason.reason_text,
            before: { value_en: current.value_en, value_ml: current.value_ml },
            after: { value_en: after.value_en, value_ml: after.value_ml },
          },
          request,
        );
        return after;
      });
      return { data: row };
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateTranslation();
      throw error;
    }
  });

  // ---- CMS pages (each save is a new draft version; publishing makes a version live)

  route(app, "GET", "admin/cms/pages/", "required", async (request) => {
    await requireAdmin(request.user, "content.manage");
    const slug = (request.query as Record<string, string | undefined>).slug;
    const params = slug ? [slug] : [];
    const clause = slug ? "slug = $1" : "true";
    return paginate(
      request,
      () => countOf(`cms_pages WHERE ${clause}`, params),
      (limit, offset) => query(pool, `${CMS_SELECT} WHERE ${clause} ORDER BY slug, locale, version DESC LIMIT ${limit} OFFSET ${offset}`, params),
    );
  });

  route(app, "POST", "admin/cms/pages/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "content.manage");
    const slugRule = string({ max: 80 });
    const body = parse(
      {
        slug: (value: unknown, present: boolean) => {
          const out = slugRule(value, present);
          if (!SLUG.test(out)) throw new ValidationError({ slug: ["Enter a valid “slug” consisting of letters, numbers, underscores or hyphens."] });
          return out;
        },
        locale: choice(["en", "ml"] as const),
        title: string({ max: 200 }),
        body: string({ trim: false }),
        reason_code: string({ max: 60, required: false }),
        reason_text: string({ max: 2000, required: false, allowBlank: true }),
      },
      bodyObject(request.body),
    );
    const id = randomUUID();
    try {
      const page = await transaction(async (db) => {
        const latest = await one<{ version: number }>(db, "SELECT max(version)::int AS version FROM cms_pages WHERE slug = $1 AND locale = $2", [body.slug, body.locale]);
        const version = (latest?.version ?? 0) + 1;
        await query(
          db,
          `INSERT INTO cms_pages (id, created_at, updated_at, slug, locale, title, body, status, version, published_at, updated_by_id)
           VALUES ($1, now(), now(), $2, $3, $4, $5, 'draft', $6, NULL, $7)`,
          [id, body.slug, body.locale, body.title, body.body, version, admin.user.id],
        );
        await audit(db, "admin.cms_page_created", { actorId: admin.user.id, actorRole: admin.role, targetType: "core.cmspage", targetId: id, reasonCode: body.reason_code || "admin_edit", reasonText: body.reason_text, after: { slug: body.slug, locale: body.locale, version } }, request);
        return one(db, `${CMS_SELECT} WHERE id = $1`, [id]);
      });
      return { data: page, status: 201 };
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("Another edit was saved at the same time. Please try again.");
      throw error;
    }
  });

  route(app, "POST", "admin/cms/pages/:id/publish/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "content.manage");
    const id = idParam(request);
    const input = bodyObject(request.body);
    const reasonCode = typeof input.reason_code === "string" && input.reason_code ? input.reason_code.slice(0, 60) : "publish";
    const page = await transaction(async (db) => {
      const row = await one<{ slug: string; locale: string; version: number }>(
        db,
        "UPDATE cms_pages SET status = 'published', published_at = now(), updated_by_id = $2, updated_at = now() WHERE id = $1 RETURNING slug, locale, version",
        [id, admin.user.id],
      );
      if (!row) throw notFound();
      await audit(db, "admin.cms_page_published", { actorId: admin.user.id, actorRole: admin.role, targetType: "core.cmspage", targetId: id, reasonCode, after: { slug: row.slug, locale: row.locale, version: row.version } }, request);
      return one(db, `${CMS_SELECT} WHERE id = $1`, [id]);
    });
    return { data: page, message: "Page published." };
  });

  // ---- platform settings

  route(app, "GET", "admin/settings/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "settings.manage");
    return { data: await settingsPayload(admin) };
  });

  route(app, "PATCH", "admin/settings/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "settings.manage");
    const input = bodyObject(request.body);
    const body = parse(
      {
        values: (value: unknown, present: boolean) => {
          if (!present || value === null) throw new ValidationError({ values: ["This field is required."] });
          if (typeof value !== "object" || Array.isArray(value)) {
            throw new ValidationError({ values: [`Expected a dictionary of items but got type "${Array.isArray(value) ? "list" : typeof value}".`] });
          }
          return value as Record<string, unknown>;
        },
        reason_code: string({ max: 60 }),
        reason_text: string({ max: 2000, required: false, allowBlank: true }),
      },
      input,
    );
    await applySettings(body.values, admin, body.reason_code, body.reason_text, request);
    return { data: await settingsPayload(admin), message: "Settings saved." };
  });

  route(app, "GET", "admin/settings/history/", "required", async (request) => {
    await requireAdmin(request.user, "settings.manage");
    const key = (request.query as Record<string, string | undefined>).key;
    const params = key ? [key] : [];
    const clause = key ? "c.key = $1" : "true";
    return paginate(
      request,
      () => countOf(`platform_setting_changes c WHERE ${clause}`, params),
      (limit, offset) =>
        query(
          pool,
          `SELECT c.id, c.key, c.before, c.after, u.full_name AS changed_by, c.reason_code, c.reason_text, c.rollback_of, c.created_at
             FROM platform_setting_changes c LEFT JOIN users u ON u.id = c.changed_by_id
            WHERE ${clause} ORDER BY c.created_at DESC, c.id LIMIT ${limit} OFFSET ${offset}`,
          params,
        ),
    );
  });

  route(app, "POST", "admin/settings/history/:id/rollback/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "settings.manage");
    const body = parse({ reason_text: string({ max: 2000 }) }, bodyObject(request.body));
    const change = await one<{ id: string; key: string; before: unknown; after: unknown }>(pool, "SELECT id, key, before, after FROM platform_setting_changes WHERE id = $1", [idParam(request)]);
    if (!change) throw notFound();
    if (!isKey(change.key)) throw conflict("This setting no longer exists.", "invalid_state");
    clearSettingsCache();
    if (!same(await getSetting(change.key), change.after)) {
      throw conflict("The setting has changed since then. Roll back the latest change first.", "stale_change");
    }
    await applySettings({ [change.key]: change.before }, admin, "rollback", body.reason_text, request, change.id);
    return { data: await settingsPayload(admin), message: "The previous value has been restored." };
  });

}
