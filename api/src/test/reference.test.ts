/**
 * Public reference lists, CMS pages and translation strings, ported from tests/backend/test_core_api.py.
 * Reference rows come from migration 0002 (the same seed as Django's seed_reference_data).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { resetState } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("DELETE FROM cms_pages");
  await pool.query("DELETE FROM translation_strings");
});

const get = (url: string, lang = "en") => app.inject({ method: "GET", url: `/api/v1/${url}`, headers: { "accept-language": lang } });

describe("reference lists", () => {
  it("lists countries in priority order, with Malayalam names", async () => {
    const data = (await get("reference/countries/")).json().data;
    expect(data.slice(0, 3).map((c: { iso2: string }) => c.iso2)).toEqual(["IN", "AE", "SA"]);
    expect(data.length).toBeGreaterThan(200);
    expect(Object.keys(data[0]).sort()).toEqual(["default_currency", "dial_code", "id", "iso2", "name", "name_en", "name_ml"]);
    expect((await get("reference/countries/", "ml")).json().data[0].name).toBe("ഇന്ത്യ");
  });

  it("needs a country for locations and filters by parent", async () => {
    const missing = await get("reference/locations/");
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe("validation_error");
    const states = (await get("reference/locations/?country=IN&parent=none")).json().data;
    expect(states).toHaveLength(36);
    const kerala = states.find((s: { name_en: string }) => s.name_en === "Kerala");
    const districts = (await get(`reference/locations/?country=IN&parent=${kerala.id}`)).json().data;
    expect(districts).toHaveLength(14);
    expect(districts[0].parent).toBe(kerala.id);
  });

  it("rejects a malformed id filter", async () => {
    const res = await get("reference/locations/?country=IN&parent=1;drop");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toHaveProperty("parent");
  });

  it("serves the optional lists publicly", async () => {
    for (const [kind, n] of [["nakshatras", 27], ["rashis", 12], ["religions", 11]] as const) {
      const res = await get(`reference/${kind}/`);
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toHaveLength(n);
    }
  });

  it("filters communities by religion and hides inactive rows", async () => {
    const religions = (await get("reference/religions/")).json().data;
    const christian = religions.find((r: { code: string }) => r.code === "christian") ?? religions[0];
    const communities = (await get(`reference/communities/?religion=${christian.id}`)).json().data;
    expect(communities.every((c: { religion: string }) => c.religion === christian.id)).toBe(true);
    if (communities.length) {
      await pool.query("UPDATE communities SET is_active = false WHERE id = $1", [communities[0].id]);
      const after = (await get(`reference/communities/?religion=${christian.id}`)).json().data;
      expect(after).toHaveLength(communities.length - 1);
      await pool.query("UPDATE communities SET is_active = true WHERE id = $1", [communities[0].id]);
    }
  });
});

describe("CMS pages", () => {
  const page = (version: number, status: string, locale = "en", body = "Body") =>
    pool.query(
      `INSERT INTO cms_pages (id, created_at, updated_at, slug, locale, title, body, status, version, published_at)
       VALUES ($1, now(), now(), 'terms', $2, 'Terms', $3, $4, $5, now())`,
      [randomUUID(), locale, body, status, version],
    );

  it("serves only published pages and falls back to English", async () => {
    await page(2, "draft", "en", "Draft");
    expect((await get("cms/pages/terms/")).statusCode).toBe(404);
    await page(1, "published", "en", "Published");
    const res = await get("cms/pages/terms/", "ml");
    expect(res.statusCode).toBe(200);
    expect(res.json().data.body).toBe("Published");
  });

  it("prefers the Malayalam page and the newest version", async () => {
    await page(1, "published", "en", "English");
    await page(1, "published", "ml", "Malayalam v1");
    await page(2, "published", "ml", "Malayalam v2");
    expect((await get("cms/pages/terms/", "ml")).json().data.body).toBe("Malayalam v2");
    expect((await get("cms/pages/terms/")).json().data.body).toBe("English");
  });

  it("answers not found in Malayalam", async () => {
    const res = await get("cms/pages/no-such-page/", "ml");
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("not_found");
    expect(res.json().message).not.toBe("Page not found.");
  });
});

describe("translation strings", () => {
  it("returns a namespace in the request language", async () => {
    await pool.query(
      `INSERT INTO translation_strings (id, created_at, updated_at, namespace, key, value_en, value_ml) VALUES ($1, now(), now(), 'web', 'hello', 'Hello', 'നമസ്കാരം')`,
      [randomUUID()],
    );
    expect((await get("i18n/web/", "ml")).json().data.hello).toBe("നമസ്കാരം");
    expect((await get("i18n/web/")).json().data.hello).toBe("Hello");
  });
});
