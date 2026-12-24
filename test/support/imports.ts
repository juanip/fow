import { withClient } from "./database.ts";

/**
 * Forgets every Import recorded, leaving the Points: the History of a user from before Imports were recorded. The app
 * records every Import it does and removes none, so through the API only Live Exploration's Points come without one.
 */
export async function forgetImports(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await client.query("DELETE FROM import");
  });
}
