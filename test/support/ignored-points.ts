import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { Circle, PointChoice, SpotDay } from "../../src/server/ignored-points.ts";

export type { Circle, PointChoice, SpotDay };

/** Asks the API for the days with Points around a spot, sending whatever the query holds, and gives the answer as it is. */
export function sendDaysAround(app: App, query: Record<string, unknown>) {
  return app.inject({
    method: "GET",
    url: "/api/points-around",
    query: Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
  });
}

/** The days with Points within a circle, newest first, each with its number of Points, as the API tells them. */
export async function daysAround(app: App, circle: Circle): Promise<SpotDay[]> {
  const response = await sendDaysAround(app, { ...circle });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ days: SpotDay[] }>().days;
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
