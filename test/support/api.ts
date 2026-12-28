import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { FogQueryResult, Rectangle } from "../../src/server/fog-query.ts";
import type { ZoneKind } from "../../src/shared/zone-kind.ts";
import type { LatLon } from "../../src/server/history.ts";
import type { Import } from "../../src/server/imports.ts";

/** Imports a `Timeline.json` exported from Android: complete, or limited to an Import Range given as its query. */
export function importTimeline(app: App, contents: string, range: { from?: string; to?: string } = {}) {
  return app.inject({
    method: "POST",
    url: "/api/imports",
    query: { source: "android-timeline", ...range },
    headers: { "content-type": "application/octet-stream" },
    payload: contents,
  });
}

/** Runs the Fog Query for a rectangle and a zoom level. */
export async function queryFog(app: App, rectangle: Rectangle, zoom: number): Promise<FogQueryResult> {
  const response = await app.inject({
    method: "GET",
    url: "/api/fog",
    query: {
      west: String(rectangle.west),
      south: String(rectangle.south),
      east: String(rectangle.east),
      north: String(rectangle.north),
      zoom: String(zoom),
    },
  });
  expect(response.statusCode).toBe(200);
  return response.json<FogQueryResult>();
}

/** A zoom level from which the map is seen from far: the Fog Query reads the overview of the zones. */
export const FAR_ZOOM = 10;

/** The zones the spot shows as on the map at the zoom level (street level unless told otherwise): none under the Fog. */
export async function zonesAt(app: App, lat: number, lon: number, zoom = 18): Promise<ZoneKind[]> {
  // A rectangle about 1 m across: the Fog Query returns a zone for it only if the spot lies in that zone.
  const half = 0.000005;
  const fog = await queryFog(
    app,
    { west: Math.max(lon - half, -180), south: lat - half, east: Math.min(lon + half, 180), north: lat + half },
    zoom,
  );
  return fog.features.map((feature) => feature.properties.zone).sort();
}

/** Whether the spot shows as explored on the map at the zoom level (street level unless told otherwise). */
export async function isExplored(app: App, lat: number, lon: number, zoom = 18): Promise<boolean> {
  return (await zonesAt(app, lat, lon, zoom)).includes("explored");
}

/** An Import as the API reports it: as the server keeps it, with its date as JSON writes it. */
export type ImportReport = Omit<Import, "importedAt"> & { importedAt: string };

/** What the API tells of the History: whether it has no Points, and where its latest Point lies. */
async function historySummary(app: App): Promise<{ empty: boolean; lastPoint: LatLon | null }> {
  const response = await app.inject({ method: "GET", url: "/api/history" });
  expect(response.statusCode).toBe(200);
  return response.json();
}

/** Whether the History has no Points, as the API tells. */
export async function historyIsEmpty(app: App): Promise<boolean> {
  return (await historySummary(app)).empty;
}

/** Where the latest Point of the History lies, as the API tells: none in an empty History. */
export async function lastPoint(app: App): Promise<LatLon | null> {
  return (await historySummary(app)).lastPoint;
}

/** The Imports done, as the API lists them. */
export async function listImports(app: App): Promise<ImportReport[]> {
  const response = await app.inject({ method: "GET", url: "/api/imports" });
  expect(response.statusCode).toBe(200);
  return response.json<ImportReport[]>();
}
