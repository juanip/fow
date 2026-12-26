import type pg from "pg";
import { notIgnored } from "./exploration.ts";
import { addToHistory, type ImportSummary } from "./history.ts";
import type { Settings } from "./settings.ts";
import type { SourcePoint } from "./sources/source-reader.ts";

/**
 * The most Points a batch may hold: hours of recording every 10 seconds, kept while the device had no connection. A
 * device with more pending sends them in several batches.
 */
export const MAX_LIVE_POINTS_IN_A_BATCH = 1_000;

/** A Point the app recorded while open, as the device sends it. */
export interface LivePoint {
  lat: number;
  lon: number;
  /** The accuracy the device estimated, in meters. */
  accuracyMeters: number;
  /** The moment it was recorded on the device, as ISO 8601: not when it reached the server. */
  recordedAt: string;
  /** The identity of its Live Session, which the device made up when the session started. */
  liveSession: string;
}

/** A batch of Live Exploration Points, as the device sends it. */
export interface LivePointBatch {
  points: LivePoint[];
}

/** What a batch of Live Exploration Points takes, as JSON Schema. */
export const livePointBatchSchema = {
  type: "object",
  required: ["points"],
  properties: {
    points: {
      type: "array",
      minItems: 1,
      maxItems: MAX_LIVE_POINTS_IN_A_BATCH,
      items: {
        type: "object",
        required: ["lat", "lon", "accuracyMeters", "recordedAt", "liveSession"],
        properties: {
          lat: { type: "number", minimum: -90, maximum: 90 },
          lon: { type: "number", minimum: -180, maximum: 180 },
          accuracyMeters: { type: "number", minimum: 0 },
          recordedAt: { type: "string", format: "date-time" },
          liveSession: { type: "string", format: "uuid" },
        },
      },
    },
  },
} as const;

/** What a batch brought into the History: like an Import's summary, though no Import is recorded, nor anything invalid. */
export type LiveExplorationSummary = Omit<ImportSummary, "invalid">;

/** Live Exploration as the Connectors list it: whether it records, for every device, and what it has recorded. */
export interface LiveExploration {
  on: boolean;
  /** How many Points of the History it recorded, whether or not other Sources brought them too, Ignored ones aside. */
  points: number;
  /** The moment the latest of them was recorded, as ISO 8601: null while it has recorded none. */
  lastPointAt: string | null;
}

/** What turning Live Exploration off or on takes. */
export interface LiveExplorationTurn {
  on: boolean;
}

/** What turning Live Exploration off or on takes, as JSON Schema. */
export const liveExplorationTurnSchema = {
  type: "object",
  required: ["on"],
  // Not `type: "boolean"`, which the API would coerce null and "false" into: only true or false turn it.
  properties: { on: { enum: [true, false] } },
} as const;

/** Live Exploration's state: on unless it was turned off, with the Points it recorded. */
export async function readLiveExploration(client: pg.ClientBase | pg.Pool): Promise<LiveExploration> {
  const { rows } = await client.query<{ on: boolean; points: number; lastPointAt: Date | null }>(
    `SELECT coalesce((SELECT is_on FROM live_exploration), true) AS on,
            count(*)::int AS points,
            max(point.recorded_at) AS "lastPointAt"
       FROM point_source
       JOIN source ON source.id = point_source.source_id AND source.connector = 'live'
       JOIN point ON point.id = point_source.point_id AND ${notIgnored("point")}`,
  );
  const [state] = rows;
  if (!state) throw new Error("Reading Live Exploration returned nothing");
  return { ...state, lastPointAt: state.lastPointAt?.toISOString() ?? null };
}

/**
 * Turns Live Exploration off or on, for every device at once. It only says whether devices record: the Points already
 * recorded stay, and those recorded while it was on are still taken.
 */
export async function turnLiveExploration(client: pg.ClientBase | pg.Pool, { on }: LiveExplorationTurn): Promise<void> {
  await client.query(
    "INSERT INTO live_exploration (is_on) VALUES ($1) ON CONFLICT (only_row) DO UPDATE SET is_on = EXCLUDED.is_on",
    [on],
  );
}

/** The id of Live Exploration's Source: there is exactly one, always continuous. */
async function liveExplorationSourceId(client: pg.ClientBase): Promise<number> {
  const { rows } = await client.query<{ id: number }>("SELECT id::int AS id FROM source WHERE connector = 'live'");
  const [found] = rows;
  if (!found) throw new Error("Live Exploration has no Source");
  return found.id;
}

/** The Points as the History takes them from a Source: each remembers its Live Session. */
function sourcePoints(points: readonly LivePoint[]): SourcePoint[] {
  return points.map(({ lat, lon, accuracyMeters, recordedAt, liveSession }) => ({
    lat,
    lon,
    accuracyMeters,
    recordedAt: new Date(recordedAt),
    metadata: { dataType: "currentPosition", liveSession },
  }));
}

/**
 * Adds a batch of Live Exploration Points to the History, with no Import, each at the moment it was recorded. A
 * Duplicate Point is not added again, so sending a batch twice adds it once. It is accepted whatever Live Exploration's
 * state now: the device may have recorded it while it was on. The zones and the Journal are then outdated. Run it within
 * the exploration lock, inside a transaction.
 */
export async function addLivePoints(
  client: pg.ClientBase,
  settings: Settings,
  points: readonly LivePoint[],
): Promise<LiveExplorationSummary> {
  const { invalid, ...summary } = await addToHistory(
    client,
    settings,
    await liveExplorationSourceId(client),
    sourcePoints(points),
  );
  return summary;
}
