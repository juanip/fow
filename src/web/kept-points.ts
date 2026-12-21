/**
 * The Live Exploration Points recorded on this device and not yet accepted by the server, as browser storage keeps
 * them between openings of the app.
 */

import type { KeptPoints, RecordedPoint } from "./recorder.ts";

/** Where this device keeps the Live Exploration Points not yet accepted. */
const KEY = "fow.pendingLivePoints";

/** What the Points need of browser storage. */
type PointStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * The Points kept in `storage`, which every opening of the app on the device shares. Where the browser offers no
 * storage, or while it is full, they are kept in memory instead: sent while the app stays open, lost when it closes.
 */
export function keptPointsIn(storage: PointStorage | undefined): KeptPoints {
  /** The Points storage couldn't take, the last time they were kept: null while it took them. */
  let inMemory: RecordedPoint[] | null = null;
  return {
    read: () => inMemory ?? pointsFrom(storage?.getItem(KEY) ?? null),
    keep(points) {
      try {
        if (!storage) throw new Error("The browser offers no storage");
        if (points.length === 0) storage.removeItem(KEY);
        else storage.setItem(KEY, JSON.stringify(points));
        inMemory = null;
      } catch (error) {
        if (inMemory === null) console.error("Keeping the pending Live Exploration Points failed", error);
        inMemory = [...points];
      }
    },
  };
}

/**
 * The Points as kept, the oldest first: none when nothing is kept or it can't be read, and without anything kept that
 * the server wouldn't take as a Point (written by another version of the app, say), which would have it refuse every
 * Point sent along.
 */
function pointsFrom(text: string | null): RecordedPoint[] {
  if (text === null) return [];
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return [];
  }
  return Array.isArray(kept) ? kept.filter(isRecordedPoint) : [];
}

/** A Live Session's identity, as the device makes it up: a UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `value` is a Point the server takes, as its schema for Live Exploration Points says. */
function isRecordedPoint(value: unknown): value is RecordedPoint {
  if (typeof value !== "object" || value === null) return false;
  const { lat, lon, accuracyMeters, recordedAt, liveSession } = value as Record<string, unknown>;
  return (
    typeof lat === "number" &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lon === "number" &&
    lon >= -180 &&
    lon <= 180 &&
    typeof accuracyMeters === "number" &&
    accuracyMeters >= 0 &&
    typeof recordedAt === "string" &&
    !Number.isNaN(Date.parse(recordedAt)) &&
    typeof liveSession === "string" &&
    UUID.test(liveSession)
  );
}
