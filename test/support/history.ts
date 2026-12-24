import { readHistory, type StoredPoint } from "../../src/server/history.ts";
import { withClient } from "./database.ts";

/**
 * Every Point in the History of the database, oldest first, with its Sources, as the server keeps them.
 *
 * A deliberate exception to testing the server through its HTTP API alone: the API lists no Points, and isn't made to
 * for the tests' sake. Tests read the History only through here, never calling the server's `readHistory` themselves,
 * and bring Points into it as the user does, through the API; only the migration tests store them straight into the
 * database, as an older version left them.
 */
export function historyIn(databaseUrl: string): Promise<StoredPoint[]> {
  return withClient(databaseUrl, readHistory);
}
