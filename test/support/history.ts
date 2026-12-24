import { readHistory, type StoredPoint } from "../../src/server/history.ts";
import { withClient } from "./database.ts";

/**
 * Every Point in the History of the database, oldest first, with its Sources, as the server keeps them. It reads the
 * database, through the server's own reader, because the API lists no Points.
 */
export function historyIn(databaseUrl: string): Promise<StoredPoint[]> {
  return withClient(databaseUrl, readHistory);
}
