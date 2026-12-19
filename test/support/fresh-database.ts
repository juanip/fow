import { randomUUID } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";

/**
 * Creates a database in the run's PostGIS with every migration applied and nothing else, and returns its URL, so each
 * test starts from an empty History. It is a copy of one migrated when the run started, which is far faster than
 * migrating each anew.
 */
export function freshDatabase(): Promise<string> {
  return createDatabase(`TEMPLATE ${inject("migratedTemplate")}`);
}

/** Creates a database in the run's PostGIS with no migration applied, and returns its URL. */
export function emptyDatabase(): Promise<string> {
  return createDatabase("");
}

async function createDatabase(options: string): Promise<string> {
  const url = new URL(inject("databaseUrl"));
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE ${name} ${options}`);
  } finally {
    await client.end();
  }
  url.pathname = `/${name}`;
  return url.href;
}
