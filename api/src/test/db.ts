/**
 * Each test run gets a fresh database built from db/migrations, like Django's --create-db.
 * Needs a local Postgres; TEST_DATABASE_ADMIN_URL points at a role that can create databases.
 */
import pg from "pg";

import { migrate } from "../db/migrate.js";

export async function createTestDatabase(): Promise<string> {
  const admin = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://thudakkam:thudakkam@localhost:5432/postgres";
  const name = `thudakkam_api_test_${process.pid}`;
  const adminClient = new pg.Client({ connectionString: admin });
  await adminClient.connect();
  await adminClient.query(`DROP DATABASE IF EXISTS ${name}`);
  await adminClient.query(`CREATE DATABASE ${name}`);
  await adminClient.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await migrate(client);
  await client.end();
  return url.toString();
}

export async function dropTestDatabase(url: string): Promise<void> {
  const admin = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://thudakkam:thudakkam@localhost:5432/postgres";
  const name = new URL(url).pathname.slice(1);
  const adminClient = new pg.Client({ connectionString: admin });
  await adminClient.connect();
  await adminClient.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await adminClient.end();
}
