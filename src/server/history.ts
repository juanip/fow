import type pg from "pg";
import { notIgnored } from "./exploration.ts";
import { isImprecise } from "./imprecise-point.ts";
import type { Settings } from "./settings.ts";
import { SOURCE_NAME } from "./sources.ts";
import { InvalidEntry, type SourcePoint } from "./sources/source-reader.ts";

export interface ImportSummary {
  /** Points the Source Reader found in the file. */
  read: number;
  /** Points added to the History. */
  new: number;
  /** Duplicate Points: already in the History, or earlier in the same file. */
  duplicates: number;
  /** Points read with the accuracy of an Imprecise Point, whether they turned out new or duplicates. */
  imprecise: number;
  /** Invalid Entries: entries of the file the Source Reader couldn't understand, skipped. */
  invalid: number;
}

/** A Duplicate Point lies within this distance of the Point it repeats... */
const DUPLICATE_DISTANCE_METERS = 20;
/** ...and within this time of it, either way. */
const DUPLICATE_TIME_MS = 1000;
const BATCH_SIZE = 5_000;
// Arbitrary key so that concurrent Imports run one after the other, each seeing the Points of the one before.
const IMPORT_LOCK = 4_242_003;

/**
 * Adds the Points of a Source, known by its id, to the History, counting the Invalid Entries skipped. A Duplicate
 * Point is not added again: the Point it repeats remembers this Source too, and takes part in Legs if this Source is
 * continuous. An Ignored Point is matched like any other, and stays ignored. Run it inside a transaction, so that a
 * failure adds nothing.
 */
export async function addToHistory(
  client: pg.ClientBase,
  settings: Settings,
  sourceId: number,
  entries: AsyncIterable<SourcePoint | InvalidEntry> | Iterable<SourcePoint | InvalidEntry>,
): Promise<ImportSummary> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [IMPORT_LOCK]);
  const summary: ImportSummary = { read: 0, new: 0, duplicates: 0, imprecise: 0, invalid: 0 };
  let batch: SourcePoint[] = [];
  const flush = async () => {
    for (const layer of layersOf(batch)) {
      const added = await insertLayer(client, sourceId, layer);
      summary.new += added.new;
      summary.duplicates += added.duplicates;
    }
    batch = [];
  };
  for await (const entry of entries) {
    if (entry instanceof InvalidEntry) {
      summary.invalid += 1;
      continue;
    }
    summary.read += 1;
    if (isImprecise(entry.accuracyMeters, settings.accuracyThresholdMeters)) summary.imprecise += 1;
    batch.push(entry);
    if (batch.length === BATCH_SIZE) await flush();
  }
  if (batch.length > 0) await flush();
  return summary;
}

/**
 * Splits a batch into layers in which no two Points are close enough in time to be duplicates of each other, so
 * that each layer can be checked against the History at once, and the next layer sees the Points the one before
 * it added. The database alone decides what is a Duplicate Point: this only orders the work, so it leaves a wide
 * margin.
 */
function layersOf(batch: SourcePoint[]): SourcePoint[][] {
  const apart = 2 * DUPLICATE_TIME_MS;
  const layers: SourcePoint[][] = [];
  const byTime = batch.toSorted((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  for (const point of byTime) {
    const time = point.recordedAt.getTime();
    const layer = layers.find((points) => time - (points.at(-1)?.recordedAt.getTime() ?? -Infinity) > apart);
    if (layer) layer.push(point);
    else layers.push([point]);
  }
  return layers;
}

/** Adds Points that can't be duplicates of each other, each one unless the History already has it. */
async function insertLayer(
  client: pg.ClientBase,
  sourceId: number,
  layer: SourcePoint[],
): Promise<Pick<ImportSummary, "new" | "duplicates">> {
  // The Point of the History each incoming Point repeats, if any: one this Source already brought, so that importing
  // again never moves a Source to another Point, else the nearest in time, then in place. The others get an id and
  // are added. Every incoming Point records its Source on the Point it ends up as, once per Source. A Point
  // repeated with a better accuracy remembers it, so that whether it is an Imprecise Point doesn't depend on which of
  // the two came first; one repeated by a Continuous Source becomes continuous. A Point Live Exploration brings with no
  // other Continuous Source remembers its Live Session, which it forgets once another Continuous Source repeats it. No
  // two incoming Points repeat the same Point: they are too far apart in time.
  const { rows } = await client.query<{ new: number; duplicates: number }>(
    `WITH source AS (
       SELECT kind = 'continuous' AS continuous, connector = 'live' AS live FROM source WHERE id = $1
     ), incoming AS (
       SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS geom, recorded_at, accuracy_m, metadata
         FROM unnest($2::float8[], $3::float8[], $4::timestamptz[], $5::float8[], $6::json[])
           AS t (lon, lat, recorded_at, accuracy_m, metadata)
     ), matched AS (
       SELECT incoming.*,
              (SELECT point.id
                 FROM point
                WHERE point.recorded_at BETWEEN incoming.recorded_at - $7 * interval '1 millisecond'
                                            AND incoming.recorded_at + $7 * interval '1 millisecond'
                  AND ST_DWithin(point.geom::geography, incoming.geom::geography, $8)
                ORDER BY EXISTS (SELECT FROM point_source
                                  WHERE point_source.point_id = point.id AND point_source.source_id = $1) DESC,
                         abs(extract(epoch FROM point.recorded_at - incoming.recorded_at)),
                         ST_Distance(point.geom::geography, incoming.geom::geography),
                         point.id
                LIMIT 1) AS existing_id
         FROM incoming
     ), fresh AS (
       SELECT matched.*, nextval(pg_get_serial_sequence('point', 'id')) AS id
         FROM matched
        WHERE existing_id IS NULL
     ), new_point AS (
       INSERT INTO point (id, geom, recorded_at, accuracy_m, best_accuracy_m, continuous, live_session)
       OVERRIDING SYSTEM VALUE
       SELECT id, geom, recorded_at, accuracy_m, coalesce(accuracy_m, 0), source.continuous,
              CASE WHEN source.live THEN (metadata ->> 'liveSession')::uuid END
         FROM fresh, source
     ), improved AS (
       UPDATE point
          SET best_accuracy_m = least(point.best_accuracy_m, coalesce(matched.accuracy_m, 0)),
              continuous = point.continuous OR source.continuous,
              live_session = CASE WHEN source.live AND NOT point.continuous
                                    THEN (matched.metadata ->> 'liveSession')::uuid
                                  WHEN source.continuous AND NOT source.live THEN NULL
                                  ELSE point.live_session
                             END
         FROM matched, source
        WHERE point.id = matched.existing_id
          AND (coalesce(matched.accuracy_m, 0) < point.best_accuracy_m
               OR (source.continuous AND NOT point.continuous)
               OR (source.continuous AND NOT source.live AND point.live_session IS NOT NULL))
     ), new_source AS (
       INSERT INTO point_source (point_id, source_id, metadata)
       SELECT id, $1, metadata FROM fresh
       UNION ALL
       SELECT existing_id, $1, metadata FROM matched WHERE existing_id IS NOT NULL
       ON CONFLICT (point_id, source_id) DO NOTHING
     )
     SELECT count(*) FILTER (WHERE existing_id IS NULL)::int AS new,
            count(*) FILTER (WHERE existing_id IS NOT NULL)::int AS duplicates
       FROM matched`,
    [
      sourceId,
      layer.map((point) => point.lon),
      layer.map((point) => point.lat),
      layer.map((point) => point.recordedAt.toISOString()),
      layer.map((point) => point.accuracyMeters),
      layer.map((point) => JSON.stringify(point.metadata)),
      DUPLICATE_TIME_MS,
      DUPLICATE_DISTANCE_METERS,
    ],
  );
  const [counts] = rows;
  if (!counts) throw new Error("Adding Points to the History returned no counts");
  return counts;
}

/**
 * Makes each Point of a Source, known by its id, take part in Legs if any of its Sources is continuous now, and not
 * otherwise, and remember its Live Session if Live Exploration is its only Continuous Source: what a change of that
 * Source's kind takes. The zones and the Journal are then outdated. Run it within the exploration lock, so that no
 * Import adds Points meanwhile.
 */
export async function followSourceKinds(client: pg.ClientBase, sourceId: number): Promise<void> {
  await client.query(
    `UPDATE point
        SET continuous = EXISTS (SELECT FROM point_source JOIN source ON source.id = point_source.source_id
                                  WHERE point_source.point_id = point.id AND source.kind = 'continuous'),
            live_session = CASE
              WHEN NOT EXISTS (SELECT FROM point_source JOIN source ON source.id = point_source.source_id
                                WHERE point_source.point_id = point.id
                                  AND source.kind = 'continuous' AND source.connector <> 'live')
                THEN (SELECT (point_source.metadata ->> 'liveSession')::uuid
                        FROM point_source JOIN source ON source.id = point_source.source_id
                       WHERE point_source.point_id = point.id AND source.connector = 'live')
            END
      WHERE id IN (SELECT point_id FROM point_source WHERE source_id = $1)`,
    [sourceId],
  );
}

/** A Point as kept in the History: where and when, with every Source it came from and what each one said. */
export interface StoredPoint extends Omit<SourcePoint, "metadata"> {
  sources: { source: string; metadata: SourcePoint["metadata"] }[];
}

/** Every Point in the History, oldest first, with its Sources in the order they brought it. */
export async function readHistory(client: pg.ClientBase): Promise<StoredPoint[]> {
  const { rows } = await client.query<StoredPoint>(
    `SELECT ST_Y(geom) AS lat, ST_X(geom) AS lon, recorded_at AS "recordedAt", accuracy_m AS "accuracyMeters",
            (SELECT json_agg(json_build_object('source', ${SOURCE_NAME}, 'metadata', point_source.metadata)
                             ORDER BY point_source.id)
               FROM point_source
               JOIN source ON source.id = point_source.source_id
              WHERE point_source.point_id = point.id) AS sources
       FROM point
      ORDER BY recorded_at, id`,
  );
  return rows;
}

/**
 * Whether the History has no Points, as the map shows it: Ignored Points aren't counted. Told by the Points themselves,
 * not by the Imports recorded: the Points imported before Imports were recorded count too.
 */
export async function historyIsEmpty(client: pg.ClientBase | pg.Pool): Promise<boolean> {
  const { rows } = await client.query<{ empty: boolean }>(`SELECT NOT EXISTS (SELECT FROM point WHERE ${notIgnored("point")}) AS empty`);
  return rows[0]?.empty ?? true;
}

/** Where something lies on the Earth, in WGS 84 degrees. */
export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * Where the latest Point of the History lies, by the moment it was recorded, Ignored Points aside: none in an empty
 * History. It may be an Imprecise Point.
 */
export async function lastPoint(client: pg.ClientBase | pg.Pool): Promise<LatLon | null> {
  const { rows } = await client.query<LatLon>(
    `SELECT ST_Y(geom) AS lat, ST_X(geom) AS lon
       FROM point
      WHERE ${notIgnored("point")}
      ORDER BY recorded_at DESC, id DESC
      LIMIT 1`,
  );
  return rows[0] ?? null;
}
