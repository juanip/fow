import type pg from "pg";
import type { ImportSummary } from "./history.ts";
import { SOURCE_NAME, type LinkableConnector } from "./sources.ts";

/**
 * The days an Import is limited to, both included, each a date (`YYYY-MM-DD`) counted in the local time of where each
 * Point was recorded.
 */
export interface ImportRange {
  from: string;
  to: string;
}

/** Whether a day (`YYYY-MM-DD`) is one of the range's: days written alike compare as text. */
export function isInRange(range: ImportRange, day: string): boolean {
  return day >= range.from && day <= range.to;
}

/** An Import done: when, from which Source, and what it brought into the History. */
export interface Import extends Omit<ImportSummary, "imprecise" | "invalid"> {
  id: number;
  /** The Source: for the file Connector, the name of its kind of file; for a link, its alias. */
  source: string;
  /** The Connector it came through. */
  connector: "file" | LinkableConnector;
  importedAt: Date;
  /** Null for the Imports done before Imprecise Points were counted. */
  imprecise: number | null;
  /** Null for the Imports done before Invalid Entries were counted. */
  invalid: number | null;
  /** The Import Range it was limited to; null for a complete Import. */
  range: ImportRange | null;
}

const COLUMNS = `import.id::int AS id, ${SOURCE_NAME} AS source, source.connector,
                 import.imported_at AS "importedAt",
                 import.points_read AS read, import.points_new AS new, import.points_duplicate AS duplicates,
                 import.points_imprecise AS imprecise, import.entries_invalid AS invalid,
                 CASE WHEN import.range_from IS NOT NULL
                      THEN json_build_object('from', import.range_from::text, 'to', import.range_to::text)
                 END AS range`;

/**
 * Records an Import from a Source, known by its id, with its summary and its Import Range (null for a complete Import).
 * Run it in the Import's transaction, so that a failed Import leaves none.
 */
export async function recordImport(
  client: pg.ClientBase,
  sourceId: number,
  summary: ImportSummary,
  range: ImportRange | null,
): Promise<Import> {
  const { rows } = await client.query<Import>(
    `WITH import AS (
       INSERT INTO import (source_id, points_read, points_new, points_duplicate, points_imprecise, entries_invalid,
                           range_from, range_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *
     )
     SELECT ${COLUMNS} FROM import JOIN source ON source.id = import.source_id`,
    [
      sourceId,
      summary.read,
      summary.new,
      summary.duplicates,
      summary.imprecise,
      summary.invalid,
      range?.from ?? null,
      range?.to ?? null,
    ],
  );
  const [recorded] = rows;
  if (!recorded) throw new Error("Recording the Import returned nothing");
  return recorded;
}

/** The Imports done, newest first. */
export async function listImports(client: pg.ClientBase | pg.Pool): Promise<Import[]> {
  const { rows } = await client.query<Import>(`SELECT ${COLUMNS}
       FROM import
       JOIN source ON source.id = import.source_id
      ORDER BY import.imported_at DESC, import.id DESC`);
  return rows;
}
