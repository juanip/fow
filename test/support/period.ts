import { expect } from "vitest";
import type { App } from "../../src/server/app.ts";
import { expandPeriod, knownAt, pointOf, type CompactPeriod, type PeriodPoint } from "../../src/shared/period.ts";
import type { ZoneKind } from "../../src/shared/zone-kind.ts";
import { withClient } from "./database.ts";

/** Asks the API for a Period, sending whatever the query holds. */
export function sendPeriod(app: App, query: Record<string, string>, headers: Record<string, string> = {}) {
  return app.inject({ method: "GET", url: "/api/period", query: { lang: "es", ...query }, headers });
}

/** Asks the API for the local days that have Points, and gives the answer as it is. */
export function sendDaysWithPoints(app: App) {
  return app.inject({ method: "GET", url: "/api/period-days" });
}

/** The local days that have Points that count, with how many each has, as the API tells them. */
export async function daysWithPoints(app: App): Promise<{ day: string; points: number }[]> {
  const response = await sendDaysWithPoints(app);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ days: { day: string; points: number }[] }>().days;
}

/** A Leg or an Inferred Leg as a test tells it: from where to where (latitude, longitude), and its kind. */
export interface ToldLeg {
  from: [number, number];
  to: [number, number];
  kind: ZoneKind;
}

/** A Period as the API answers it, read whole: its Points, and the Legs and Inferred Legs between them. */
export interface ToldPeriod {
  points: PeriodPoint[];
  legs: ToldLeg[];
}

/**
 * Rounds a position to about ten meters, for comparing positions that went through the database's geometry, of Points
 * farther apart than that.
 */
const near = ([lat, lon]: [number, number]): [number, number] => [Number(lat.toFixed(4)), Number(lon.toFixed(4))];

/** The Period of these days, as the API answers it, read whole. */
export async function askPeriod(app: App, from: string, to: string): Promise<ToldPeriod> {
  const response = await sendPeriod(app, { from, to });
  expect(response.statusCode, response.body).toBe(200);
  const period = expandPeriod(response.json<CompactPeriod>());
  const points = Array.from({ length: period.size }, (_, index) => pointOf(period, index));
  const positionOf = (index: number): [number, number] => {
    const point = points[index];
    if (!point) throw new Error(`A Leg joins a Point the Period lacks: ${String(index)}`);
    return near([point.lat, point.lon]);
  };
  return {
    points,
    legs: period.legs.map((leg) => ({ from: positionOf(leg.from), to: positionOf(leg.to), kind: leg.kind })),
  };
}

/**
 * The Legs and Inferred Legs Exploration keeps for the full map, by where they leave from and arrive at, and their kind.
 *
 * A deliberate exception to testing the server through its HTTP API alone, as `historyIn` is: the API tells the full
 * map's zones, not what joins its Points, and isn't made to for the tests' sake.
 */
export function storedLegs(databaseUrl: string): Promise<ToldLeg[]> {
  return withClient(databaseUrl, async (client) => {
    const { rows } = await client.query<{ from_lat: number; from_lon: number; to_lat: number; to_lon: number; kind: ZoneKind }>(
      `SELECT DISTINCT ON (leg.point_id, leg.kind)
              ST_Y(ST_StartPoint(leg.geom)) AS from_lat, ST_X(ST_StartPoint(leg.geom)) AS from_lon,
              ST_Y(point.geom) AS to_lat, ST_X(point.geom) AS to_lon, leg.kind
         FROM leg
         JOIN point ON point.id = leg.point_id
        WHERE ST_GeometryType(leg.geom) = 'ST_LineString'
        ORDER BY leg.point_id, leg.kind, leg.id`,
    );
    return rows.map((row) => ({ from: near([row.from_lat, row.from_lon]), to: near([row.to_lat, row.to_lon]), kind: row.kind }));
  });
}

/** Legs told as one line each, sorted, for comparing sets of them. */
export function linesOf(legs: readonly ToldLeg[]): string[] {
  return legs.map(({ from, to, kind }) => `${kind} ${from.join(",")} → ${to.join(",")}`).sort();
}

/** A Known Place of a Period as a test tells it: what it is called, and where the Point or the Leg that made it known is. */
export interface ToldPlace {
  name: string;
  kind: string;
  /** The Point that made it known, by its position (latitude, longitude), or the Leg, by where it leaves and arrives. */
  madeBy: { point: [number, number] } | { leg: { from: [number, number]; to: [number, number] }; along: number };
  /** When the Replay's marker has cleared enough for it to be known: a Point's index, and the fraction on to the next. */
  moment: number;
}

/** The Known Places of the Period of these days, in the language asked for, in the order the API gives them. */
export async function askPlaces(app: App, from: string, to: string, lang = "es"): Promise<ToldPlace[]> {
  const response = await sendPeriod(app, { from, to, lang });
  expect(response.statusCode, response.body).toBe(200);
  const period = expandPeriod(response.json<CompactPeriod>());
  const positionOf = (index: number): [number, number] => near([period.lat[index] ?? Number.NaN, period.lon[index] ?? Number.NaN]);
  return period.places.map((place) => {
    const leg = period.legs[place.leg];
    return {
      name: place.name,
      kind: place.kind,
      madeBy: leg
        ? { leg: { from: positionOf(leg.from), to: positionOf(leg.to) }, along: place.along }
        : { point: positionOf(place.point) },
      moment: knownAt(period, place),
    };
  });
}

/** The names of the Known Places of the Period of these days, sorted. */
export async function placeNames(app: App, from: string, to: string, lang = "es"): Promise<string[]> {
  return (await askPlaces(app, from, to, lang)).map((place) => place.name).sort();
}
