import pg from "pg";

import { config } from "../config.js";

// Return timestamps as Date and bigints as strings (default); jsonb is parsed by pg.
// Calendar dates stay "YYYY-MM-DD" strings, so no time zone can shift them by a day.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
export const pool = new pg.Pool({
  connectionString: config.databaseUrl.replace(/[?&]sslmode=require/, ""),
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  ssl: config.dbSsl ? { rejectUnauthorized: true, ca: config.dbCaCert || undefined } : undefined,
});

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  db: Db,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const result = await db.query<T>(text, values);
  return result.rows;
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(
  db: Db,
  text: string,
  values: unknown[] = [],
): Promise<T | undefined> {
  const rows = await query<T>(db, text, values);
  return rows[0];
}

/** Run `work` in a transaction. Errors roll back and are re-thrown. */
export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
