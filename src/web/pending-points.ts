/**
 * The Live Exploration Points recorded on this device and not yet accepted by the server, as kept in browser storage
 * between openings of the app.
 */

import type { RecordedPoint } from "./recorder.ts";

/** Where this device keeps the Live Exploration Points not yet accepted. */
export const PENDING_POINTS_KEY = "fow.pendingLivePoints";

/** The Points as browser storage keeps them. */
export const textOfPendingPoints = (points: readonly RecordedPoint[]): string => JSON.stringify(points);

/**
 * The Points kept in browser storage, the oldest first: none when nothing is kept or it can't be read, and without
 * anything kept that isn't a Point (written by another version of the app, say).
 */
export function pendingPointsFrom(text: string | null): RecordedPoint[] {
  if (text === null) return [];
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return [];
  }
  return Array.isArray(kept) ? kept.filter(isRecordedPoint) : [];
}

function isRecordedPoint(value: unknown): value is RecordedPoint {
  if (typeof value !== "object" || value === null) return false;
  const { lat, lon, accuracyMeters, recordedAt, liveSession } = value as Record<string, unknown>;
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    typeof accuracyMeters === "number" &&
    typeof recordedAt === "string" &&
    typeof liveSession === "string"
  );
}
