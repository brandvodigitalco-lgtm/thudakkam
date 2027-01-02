import { createTestDatabase, dropTestDatabase } from "./db.js";

let url = "";

export async function setup(): Promise<void> {
  url = await createTestDatabase();
  process.env.DATABASE_URL = url;
}

export async function teardown(): Promise<void> {
  if (url) await dropTestDatabase(url);
}
