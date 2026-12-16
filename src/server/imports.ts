import type pg from "pg";
import type { ImportSummary } from "./history.ts";

/** An Import done: when, from which Source, and what it brought into the History. */
export interface Import extends ImportSummary {
  id: number;
  source: string;
  importedAt: Date;
}

const COLUMNS = `id::int AS id, source, imported_at AS "importedAt",
                 points_read AS read, points_new AS new, points_duplicate AS duplicates`;

/** Records an Import with its summary. Run it in the Import's transaction, so that a failed Import leaves none. */
export async function recordImport(client: pg.ClientBase, source: string, summary: ImportSummary): Promise<Import> {
  const { rows } = await client.query<Import>(
    `INSERT INTO import (source, points_read, points_new, points_duplicate)
     VALUES ($1, $2, $3, $4)
     RETURNING ${COLUMNS}`,
    [source, summary.read, summary.new, summary.duplicates],
  );
  const [recorded] = rows;
  if (!recorded) throw new Error("Recording the Import returned nothing");
  return recorded;
}

/** The Imports done, newest first. */
export async function listImports(client: pg.ClientBase | pg.Pool): Promise<Import[]> {
  const { rows } = await client.query<Import>(`SELECT ${COLUMNS} FROM import ORDER BY imported_at DESC, id DESC`);
  return rows;
}
