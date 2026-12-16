import type pg from "pg";
import type { ImportSummary } from "./history.ts";

/** An Import done: when, from which Source, and what it brought into the History. */
export interface Import extends Omit<ImportSummary, "imprecise" | "invalid"> {
  id: number;
  source: string;
  importedAt: Date;
  /** Null for the Imports done before Imprecise Points were counted. */
  imprecise: number | null;
  /** Null for the Imports done before Invalid Entries were counted. */
  invalid: number | null;
}

const COLUMNS = `id::int AS id, source, imported_at AS "importedAt",
                 points_read AS read, points_new AS new, points_duplicate AS duplicates,
                 points_imprecise AS imprecise, entries_invalid AS invalid`;

/** Records an Import with its summary. Run it in the Import's transaction, so that a failed Import leaves none. */
export async function recordImport(client: pg.ClientBase, source: string, summary: ImportSummary): Promise<Import> {
  const { rows } = await client.query<Import>(
    `INSERT INTO import (source, points_read, points_new, points_duplicate, points_imprecise,
                         entries_invalid)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${COLUMNS}`,
    [source, summary.read, summary.new, summary.duplicates, summary.imprecise, summary.invalid],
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
