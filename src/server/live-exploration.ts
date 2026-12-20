import type pg from "pg";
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
  const summary = await addToHistory(client, settings, await liveExplorationSourceId(client), sourcePoints(points));
  return { read: summary.read, new: summary.new, duplicates: summary.duplicates, imprecise: summary.imprecise };
}
