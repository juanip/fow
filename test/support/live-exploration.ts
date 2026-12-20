import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { LiveExplorationSummary } from "../../src/server/live-exploration.ts";
import { metersAway } from "./spot.ts";

/** A Point as the app records it while open, in a Live Session. */
export interface LivePoint {
  lat: number;
  lon: number;
  accuracyMeters: number;
  /** ISO 8601: the moment it was recorded on the device. */
  recordedAt: string;
  liveSession: string;
}

/** Two Live Sessions' identities, as a device makes them up: synthetic. */
export const SESSION = "6a1f6c1e-2f43-4d36-9a57-1d2c3b4a5e6f";
export const OTHER_SESSION = "0b9d8c7a-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

/**
 * A Point of the SESSION this many meters north and east of the spot, this many minutes after 10:00 on the spot's day,
 * with a good accuracy unless told otherwise.
 */
export function livePoint(northMeters: number, eastMeters: number, minutes: number, accuracyMeters = 10): LivePoint {
  const [lat, lon] = metersAway(northMeters, eastMeters);
  const recordedAt = new Date(Date.parse("2024-05-01T10:00:00.000-03:00") + minutes * 60_000).toISOString();
  return { lat, lon, accuracyMeters, recordedAt, liveSession: SESSION };
}

/** Sends a batch of Live Exploration Points, as the app does, whatever the answer. */
export function sendLivePoints(app: App, points: unknown[]) {
  return app.inject({ method: "POST", url: "/api/live-exploration/points", payload: { points } });
}

/** Sends a batch of Live Exploration Points, expecting them accepted, and tells what they brought into the History. */
export async function recordLivePoints(app: App, points: LivePoint[]): Promise<LiveExplorationSummary> {
  const response = await sendLivePoints(app, points);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<LiveExplorationSummary>();
}
