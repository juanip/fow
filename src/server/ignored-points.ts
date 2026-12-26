import type pg from "pg";
import { lockExploration, notIgnored, updateZones, type ZoneUpdate } from "./exploration.ts";
import type { LatLon } from "./history.ts";
import { withLocalDays } from "./local-day.ts";
import type { Settings } from "./settings.ts";

/** The widest circle Points are chosen in: a whole region. */
export const MAX_CIRCLE_RADIUS_METERS = 300_000;

/** The most days a choice of Points may hold: every day of a long life. */
export const MAX_CHOSEN_DAYS = 50_000;

/** A circle around a spot, measured on the globe. */
export interface Circle extends LatLon {
  radiusMeters: number;
}

/** Points chosen to be ignored: those within a circle, on some local days. */
export interface PointChoice extends Circle {
  /** Local days (see `withLocalDays`), as `YYYY-MM-DD`. */
  days: string[];
}

/** A local day with Points around a spot, and how many it has there. */
export interface SpotDay {
  /** As `YYYY-MM-DD` (see `withLocalDays`). */
  day: string;
  points: number;
}

/** A choice that doesn't hold the number of Points expected: what it was shown to hold has changed since. */
export class ChoiceChangedError extends Error {
  /** How many Points the choice holds now. */
  readonly points: number;

  constructor(points: number) {
    super(`The choice holds ${String(points)} Points now`);
    this.points = points;
  }
}

/**
 * The Points within a circle that aren't ignored yet, Imprecise Points included, as a SQL query of each one's `id`,
 * `recorded_at` and local `day`. `circle` gives the SQL of its latitude, longitude and radius in meters (parameters,
 * say).
 *
 * The distance is measured on the globe, so a circle may cross the antimeridian, or reach over a pole.
 */
export function pointsInCircle(circle: { lat: string; lon: string; radiusMeters: string }): string {
  return `WITH circled AS MATERIALIZED (
       SELECT id, geom, recorded_at
         FROM point
        WHERE ${notIgnored("point")}
          AND ST_DWithin(geom::geography,
                         ST_SetSRID(ST_MakePoint(${circle.lon}, ${circle.lat}), 4326)::geography,
                         ${circle.radiusMeters})
     )
     SELECT id, recorded_at, day FROM (${withLocalDays("circled")}) AS dated`;
}

/**
 * The local days with Points within a circle, newest first, each with how many it has there: as many as ignoring the
 * Points of that day within that circle would take, Imprecise Points included and Ignored Points left out.
 */
export async function daysAround(db: pg.ClientBase | pg.Pool, circle: Circle): Promise<SpotDay[]> {
  const { rows } = await db.query<SpotDay>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*)::int AS points
       FROM (${pointsInCircle({ lat: "$1", lon: "$2", radiusMeters: "$3" })}) AS circled
      GROUP BY circled.day
      ORDER BY circled.day DESC`,
    [circle.lat, circle.lon, circle.radiusMeters],
  );
  return rows;
}

/**
 * Makes the Points a choice holds Ignored Points, all at the same moment, and brings the zones up to date without them:
 * tells how many it ignored. Run it in a transaction, with the Settings in force; rolling the transaction back leaves
 * everything as it was, which a preview may do. The Journal is left to the caller.
 *
 * With `expectedPoints`, a choice that holds another number of Points throws a `ChoiceChangedError` before anything is
 * derived, and the transaction must be rolled back. With `keepPreviousZones`, the zones it changes are kept as they
 * were (see `updateZones`).
 */
export async function ignoreChosenPoints(
  client: pg.ClientBase,
  settings: Settings,
  choice: PointChoice,
  { expectedPoints, keepPreviousZones }: { expectedPoints?: number } & ZoneUpdate = {},
): Promise<number> {
  await lockExploration(client);
  const { rowCount } = await client.query(
    `UPDATE point
        SET ignored_at = now()
      WHERE id IN (SELECT id FROM (${pointsInCircle({ lat: "$1", lon: "$2", radiusMeters: "$3" })}) AS chosen
                    WHERE day = ANY ($4::date[]))`,
    [choice.lat, choice.lon, choice.radiusMeters, choice.days],
  );
  const ignored = rowCount ?? 0;
  if (expectedPoints !== undefined && ignored !== expectedPoints) throw new ChoiceChangedError(ignored);
  if (ignored > 0) await updateZones(client, settings, { keepPreviousZones });
  return ignored;
}
