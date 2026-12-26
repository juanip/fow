import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import type { PointChoice } from "../../src/server/ignored-points.ts";

export type { PointChoice };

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

/**
 * How many Points a choice holds now, as the API tells when refusing to ignore them for a count that doesn't match.
 * Until the API lists the days around a spot, the only way to ask it.
 */
export async function pointsChosen(app: App, choice: PointChoice): Promise<number> {
  const response = await sendIgnore(app, { ...choice, expectedPoints: Number.MAX_SAFE_INTEGER });
  expect(response.statusCode, response.body).toBe(409);
  return response.json<{ points: number }>().points;
}

/** Ignores every Point a choice holds now, whatever their number, and tells how many it ignored. */
export async function ignoreAllChosen(app: App, choice: PointChoice): Promise<number> {
  return ignorePoints(app, choice, await pointsChosen(app, choice));
}
