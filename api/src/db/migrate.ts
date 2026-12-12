/**
 * Applies db/migrations/*.sql in order, each in its own transaction, and records them in
 * api_schema_migrations. A database first created by the Django backend already has the
 * baseline (0001, 0002), so those are recorded without running.
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type pg from "pg";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../db/migrations");
const BASELINE = ["0001_baseline.sql", "0002_reference_data.sql"];

export async function migrate(client: pg.ClientBase, log: (line: string) => void = () => undefined): Promise<string[]> {
  await client.query(`CREATE TABLE IF NOT EXISTS public.api_schema_migrations (
    name character varying(200) PRIMARY KEY,
    applied_at timestamp with time zone NOT NULL DEFAULT now()
  )`);
  // One migrator at a time, even if two deploys overlap.
  await client.query("SELECT pg_advisory_lock(727100)");
  try {
    const done = new Set(
      (await client.query<{ name: string }>("SELECT name FROM public.api_schema_migrations")).rows.map((row) => row.name),
    );
    const madeByDjango =
      done.size === 0 &&
      (await client.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'"))
        .rowCount === 1;
    if (madeByDjango) {
      for (const name of BASELINE) {
        await client.query("INSERT INTO public.api_schema_migrations (name) VALUES ($1)", [name]);
        done.add(name);
        log(`recorded ${name} (database already has it)`);
      }
    }
    const files = (await readdir(MIGRATIONS_DIR)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
    const applied: string[] = [];
    for (const name of files) {
      if (done.has(name)) continue;
      const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO public.api_schema_migrations (name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${(error as Error).message}`);
      }
      applied.push(name);
      log(`applied ${name}`);
    }
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock(727100)");
  }
}

// `npm run migrate`. Kept free of top-level await so server.js (which imports this file) can be
// loaded with require() by Hostinger's LiteSpeed runner.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void (async () => {
    const { pool } = await import("./pool.js");
    const client = await pool.connect();
    try {
      const applied = await migrate(client, (line) => console.log(line));
      console.log(applied.length ? `Done: ${applied.length} migration(s).` : "Database is up to date.");
    } finally {
      client.release();
      await pool.end();
    }
  })().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
