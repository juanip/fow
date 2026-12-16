import type pg from "pg";
import type { SourcePoint } from "./sources/source-reader.ts";

export interface ImportSummary {
  /** Points the Source Reader found in the file. */
  read: number;
  /** Points added to the History. */
  stored: number;
}

const BATCH_SIZE = 5_000;

/** Adds the Points of a Source to the History. Run it inside a transaction, so that a failure adds nothing. */
export async function addToHistory(
  client: pg.ClientBase,
  source: string,
  points: AsyncIterable<SourcePoint>,
): Promise<ImportSummary> {
  const summary: ImportSummary = { read: 0, stored: 0 };
  let batch: SourcePoint[] = [];
  const flush = async () => {
    summary.stored += await insertBatch(client, source, batch);
    batch = [];
  };
  for await (const point of points) {
    summary.read += 1;
    batch.push(point);
    if (batch.length === BATCH_SIZE) await flush();
  }
  if (batch.length > 0) await flush();
  return summary;
}

async function insertBatch(client: pg.ClientBase, source: string, batch: SourcePoint[]): Promise<number> {
  const { rowCount } = await client.query(
    `INSERT INTO point (geom, recorded_at, accuracy_m, source, metadata)
     SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326), recorded_at, accuracy_m, $1, metadata
       FROM unnest($2::float8[], $3::float8[], $4::timestamptz[], $5::float8[], $6::json[])
         AS t (lon, lat, recorded_at, accuracy_m, metadata)`,
    [
      source,
      batch.map((point) => point.lon),
      batch.map((point) => point.lat),
      batch.map((point) => point.recordedAt.toISOString()),
      batch.map((point) => point.accuracyMeters),
      batch.map((point) => JSON.stringify(point.metadata)),
    ],
  );
  return rowCount ?? 0;
}

/** A Point as kept in the History. */
export interface StoredPoint extends SourcePoint {
  source: string;
}

/** Every Point in the History, oldest first. */
export async function readHistory(client: pg.ClientBase): Promise<StoredPoint[]> {
  const { rows } = await client.query<StoredPoint>(
    `SELECT source, ST_Y(geom) AS lat, ST_X(geom) AS lon,
            recorded_at AS "recordedAt", accuracy_m AS "accuracyMeters", metadata
       FROM point
      ORDER BY recorded_at, id`,
  );
  return rows;
}
