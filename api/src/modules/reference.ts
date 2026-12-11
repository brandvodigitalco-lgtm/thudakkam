/**
 * Public endpoints: reference option lists, CMS pages and admin-editable translation strings.
 * Unpaginated, active rows only, names in the request language (Malayalam falls back to English).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { AppError, ValidationError } from "../core/errors.js";
import { one, pool, query } from "../db/pool.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[-a-zA-Z0-9_]+$/;

interface Filter {
  /** SQL expression compared with the parameter. */
  expr: string;
  uuid?: boolean;
}

interface ListSpec {
  table: string;
  /** Output fields besides id/name/name_en/name_ml. */
  columns: string;
  /** Query parameter → filter; the value "none" asks for rows where it is empty. */
  filters?: Record<string, Filter>;
  orderBy: string;
}

const BY_NAME = "t.sort_order, t.name_en";

const LISTS: Record<string, ListSpec> = {
  countries: { table: "countries", columns: "t.iso2, t.dial_code, t.default_currency", orderBy: BY_NAME },
  locations: {
    table: "locations",
    columns: "t.country_id AS country, t.parent_id AS parent, t.type, t.code",
    filters: {
      country: { expr: "(SELECT c.iso2 FROM countries c WHERE c.id = t.country_id)" },
      parent: { expr: "t.parent_id", uuid: true },
      type: { expr: "t.type" },
    },
    orderBy: BY_NAME,
  },
  languages: { table: "languages", columns: "t.code", orderBy: BY_NAME },
  religions: { table: "religions", columns: "t.code", orderBy: BY_NAME },
  communities: { table: "communities", columns: "t.religion_id AS religion, t.code", filters: { religion: { expr: "t.religion_id", uuid: true } }, orderBy: BY_NAME },
  "sub-communities": {
    table: "sub_communities",
    columns: "t.community_id AS community, t.code",
    filters: { community: { expr: "t.community_id", uuid: true } },
    orderBy: BY_NAME,
  },
  nakshatras: { table: "nakshatras", columns: "t.number, t.code", orderBy: "t.number" },
  rashis: { table: "rashis", columns: "t.number, t.code", orderBy: "t.number" },
};

async function list(request: FastifyRequest, spec: ListSpec) {
  const params = request.query as Record<string, string | undefined>;
  const where = ["t.is_active"];
  const values: unknown[] = [];
  for (const [param, filter] of Object.entries(spec.filters ?? {})) {
    const value = params[param];
    if (value === "none") {
      where.push(`${filter.expr} IS NULL`);
    } else if (value) {
      if (filter.uuid && !UUID.test(value)) throw new ValidationError({ [param]: ["Enter a valid UUID."] });
      values.push(value);
      where.push(`${filter.expr} = $${values.length}`);
    }
  }
  const name = request.lang === "ml" ? "COALESCE(NULLIF(t.name_ml, ''), t.name_en)" : "t.name_en";
  const rows = await query(
    pool,
    `SELECT t.id, ${spec.columns}, ${name} AS name, t.name_en, t.name_ml
       FROM ${spec.table} t WHERE ${where.join(" AND ")} ORDER BY ${spec.orderBy}`,
    values,
  );
  return { data: rows };
}

export function registerReference(app: FastifyInstance): void {
  for (const [path, spec] of Object.entries(LISTS)) {
    route(app, "GET", `reference/${path}/`, "none", async (request) => {
      if (path === "locations" && !(request.query as Record<string, string | undefined>).country) {
        throw new AppError("Choose a country.", "validation_error");
      }
      return list(request, spec);
    });
  }

  route(app, "GET", "cms/pages/:slug/", "none", async (request) => {
    const { slug } = request.params as { slug: string };
    const missing = new AppError("Page not found.", "not_found", 404);
    if (!SLUG.test(slug)) throw missing;
    // The page in the request language, else the English one; newest published version.
    const page = await one(
      pool,
      `SELECT slug, locale, title, body, version, published_at FROM cms_pages
        WHERE slug = $1 AND status = 'published' AND locale IN ($2, 'en')
        ORDER BY (locale = $2) DESC, version DESC LIMIT 1`,
      [slug, request.lang],
    );
    if (!page) throw missing;
    return { data: page };
  });

  route(app, "GET", "i18n/:namespace/", "none", async (request) => {
    const { namespace } = request.params as { namespace: string };
    if (!SLUG.test(namespace)) throw new AppError("Not found.", "not_found", 404);
    const rows = await query<{ key: string; value_en: string; value_ml: string }>(
      pool,
      "SELECT key, value_en, value_ml FROM translation_strings WHERE namespace = $1",
      [namespace],
    );
    const ml = request.lang === "ml";
    return { data: Object.fromEntries(rows.map((r) => [r.key, ml && r.value_ml ? r.value_ml : r.value_en])) };
  });
}
