import pg from "pg";
import { readHistory, type StoredPoint } from "../../src/server/history.ts";

/** Every Point in the History of the database, oldest first, with its Sources, as the server keeps them. */
export async function historyIn(databaseUrl: string): Promise<StoredPoint[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await readHistory(client);
  } finally {
    await client.end();
  }
}
