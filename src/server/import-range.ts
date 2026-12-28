import type pg from "pg";
import { isInRange, type ImportRange } from "./imports.ts";
import { withLocalDays } from "./local-day.ts";
import { InvalidEntry, type SourcePoint } from "./sources/source-reader.ts";

/** How many Points have their local days told at once. */
const BATCH_SIZE = 5_000;

/**
 * The entries of a Source's file that an Import limited to the range brings and counts: each Point recorded on its
 * days, in the local time of where it was recorded (the Journal's rule, whatever offset the file writes), and each
 * Invalid Entry with a day of its own, as the file writes it, within them. Reads the entries as they come, never all
 * at once, and keeps the Points in the order they came.
 */
export async function* withinImportRange(
  client: pg.ClientBase,
  entries: AsyncIterable<SourcePoint | InvalidEntry>,
  range: ImportRange,
): AsyncIterable<SourcePoint | InvalidEntry> {
  let batch: SourcePoint[] = [];
  for await (const entry of entries) {
    if (entry instanceof InvalidEntry) {
      if (entry.days.some((day) => isInRange(range, day))) yield entry;
      continue;
    }
    batch.push(entry);
    if (batch.length === BATCH_SIZE) {
      yield* await recordedWithin(client, batch, range);
      batch = [];
    }
  }
  if (batch.length > 0) yield* await recordedWithin(client, batch, range);
}

/** The Points of the batch recorded on the range's days, in their local time. */
async function recordedWithin(client: pg.ClientBase, batch: SourcePoint[], range: ImportRange): Promise<SourcePoint[]> {
  const { rows } = await client.query<{ index: number }>(
    `SELECT index::int AS index
       FROM (${withLocalDays(`(SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS geom, recorded_at, index
                                FROM unnest($1::float8[], $2::float8[], $3::timestamptz[])
                                       WITH ORDINALITY AS t (lon, lat, recorded_at, index))`)}) AS dated
      WHERE day BETWEEN $4::date AND $5::date
      ORDER BY index`,
    [
      batch.map((point) => point.lon),
      batch.map((point) => point.lat),
      batch.map((point) => point.recordedAt.toISOString()),
      range.from,
      range.to,
    ],
  );
  return rows.map(({ index }) => {
    const point = batch[index - 1];
    if (!point) throw new Error("Telling the local days of Points returned one that wasn't asked about");
    return point;
  });
}
