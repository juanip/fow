import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { MultiPolygon, Polygon } from "geojson";
import type { Circle, PointChoice, PointsAround, SpotDay } from "../../src/server/ignored-points.ts";
import type { IgnoringPreview } from "../../src/shared/ignoring-preview.ts";
import type { ZoneKind } from "../../src/shared/zone-kind.ts";

export type { Circle, IgnoringPreview, PointChoice, PointsAround, SpotDay };

/** Asks the API for the days with Points around a spot, sending whatever the query holds, and gives the answer as it is. */
export function sendDaysAround(app: App, query: Record<string, unknown>) {
  return app.inject({
    method: "GET",
    url: "/api/points-around",
    query: Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
  });
}

/** What the API tells of the Points within a circle: their days, and the Legs through it when it has none. */
export async function pointsAround(app: App, circle: Circle): Promise<PointsAround> {
  const response = await sendDaysAround(app, { ...circle });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<PointsAround>();
}

/** The days with Points within a circle, newest first, each with its number of Points, as the API tells them. */
export async function daysAround(app: App, circle: Circle): Promise<SpotDay[]> {
  return (await pointsAround(app, circle)).days;
}

/**
 * Asks the API to ignore Points, sending whatever the body holds (a choice and the number of Points expected, or values
 * that make no sense), and gives the answer as it is.
 */
export function sendIgnore(app: App, body: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/ignored-points", payload: body });
}

/** Ignores the Points of a choice, which must hold `expectedPoints`, and tells how many the API ignored. */
export async function ignorePoints(app: App, choice: PointChoice, expectedPoints: number): Promise<number> {
  const response = await sendIgnore(app, { ...choice, expectedPoints });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ ignored: number }>().ignored;
}

/** How many Points a choice holds now: those the API tells within its circle on its days. */
export async function pointsChosen(app: App, choice: PointChoice): Promise<number> {
  const { days, ...circle } = choice;
  return (await daysAround(app, circle))
    .filter(({ day }) => days.includes(day))
    .reduce((sum, { points }) => sum + points, 0);
}

/** Ignores every Point a choice holds now, whatever their number, and tells how many it ignored. */
export async function ignoreAllChosen(app: App, choice: PointChoice): Promise<number> {
  return ignorePoints(app, choice, await pointsChosen(app, choice));
}

/** Asks the API what ignoring the Points of a choice would do, sending whatever the body holds, and gives the answer. */
export function sendPreview(app: App, body: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/ignored-points/preview", payload: { lang: "en", ...body } });
}

/** What ignoring the Points of a choice would do, as the API tells it, with places named in English. */
export async function previewIgnoring(app: App, choice: PointChoice): Promise<IgnoringPreview> {
  const response = await sendPreview(app, { ...choice });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<IgnoringPreview>();
}

/**
 * The zone a spot would show after ignoring, as a preview tells it: none where the Fog would return, and "unchanged"
 * where the preview tells of no change.
 */
export function previewedZoneAt(preview: IgnoringPreview, lat: number, lon: number): ZoneKind | null | "unchanged" {
  const area = preview.areas.features.find((feature) => covers(feature.geometry, lon, lat));
  return area ? area.properties.zone : "unchanged";
}

/** Whether a polygon covers a position, by the even-odd rule over all of its rings: its holes are left out. */
function covers(geometry: Polygon | MultiPolygon, lon: number, lat: number): boolean {
  const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates.flat();
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi = 0, yi = 0] = ring[i] ?? [];
      const [xj = 0, yj = 0] = ring[j] ?? [];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
