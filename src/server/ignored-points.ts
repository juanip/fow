import type pg from "pg";
import { CELL_DEGREES } from "./cell-grid.ts";
import {
  countsOnTheMap,
  LEG_PIECE_METERS,
  lockExploration,
  MIN_METERS_PER_DEGREE,
  notIgnored,
  updateZones,
  type ZoneUpdate,
} from "./exploration.ts";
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

/** How much longer than this a fast Leg must be to be a jump: a GPS fix gone astray rarely lands farther. */
export const JUMP_MIN_METERS = 5_000;

/**
 * An implausibly fast jump: a Leg between a Point within a circle and one outside it that is faster than the
 * Exploration Speed and longer than `JUMP_MIN_METERS`, told by its length on the globe and the time between its ends.
 */
export interface Jump {
  meters: number;
  seconds: number;
}

/** A local day with Points around a spot, how many it has there, and its fastest jump, if any. */
export interface SpotDay {
  /** As `YYYY-MM-DD` (see `withLocalDays`). */
  day: string;
  points: number;
  jump?: Jump;
}

/**
 * What there is around a spot: the days with Points within the circle, newest first, and, when it has none, how many
 * Legs and Inferred Legs pass through it.
 */
export interface PointsAround {
  days: SpotDay[];
  legs?: number;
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

/** The centre of a circle on the globe, as the SQL of a geography, from the SQL of its latitude and longitude. */
function globeCentre(lat: string, lon: string): string {
  return `ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography`;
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
          AND ST_DWithin(geom::geography, ${globeCentre(circle.lat, circle.lon)}, ${circle.radiusMeters})
     )
     SELECT id, recorded_at, day FROM (${withLocalDays("circled")}) AS dated`;
}

/**
 * The local days with Points within a circle, newest first, each with how many it has there (as many as ignoring the
 * Points of that day within that circle would take, Imprecise Points included and Ignored Points left out) and its
 * fastest jump, if any: the one covered at the highest speed. A jump belongs to the day of its end within the circle.
 * `accuracyThresholdMeters` is the Settings' threshold of an Imprecise Point.
 *
 * Whether a Leg is faster than the Exploration Speed is what the stored Legs tell: those of the Transit Zone. So jumps
 * follow the rules of Legs as they are: Imprecise and Ignored Points make none, and two Points recorded at the same
 * moment make one only when far enough apart for their Leg to be fast, and it is then faster than any other. Fast Legs
 * are few, so they are found by their pieces through the circle rather than by the Legs of every Point in it, which at
 * a spot of years would take seconds.
 */
export async function daysAround(
  db: pg.ClientBase | pg.Pool,
  circle: Circle,
  accuracyThresholdMeters: number,
): Promise<SpotDay[]> {
  const near = piecesNear("leg", circle, 6);
  const centre = globeCentre("$1", "$2");
  const { rows } = await db.query<{ day: string; points: number; meters: number | null; seconds: number | null }>(
    `WITH around AS MATERIALIZED (
       ${pointsInCircle({ lat: "$1", lon: "$2", radiusMeters: "$3" })}
     ), counted AS (
       SELECT day, count(*)::int AS points FROM around GROUP BY day
     ), fast_leg AS MATERIALIZED (
       -- The fast Legs through the circle, each by the Point it arrives at.
       SELECT DISTINCT leg.point_id AS id
         FROM leg
        WHERE ${near.condition}
          AND leg.kind = 'transit'
          AND ST_DWithin(leg.geom::geography, ${centre}, $3)
     ), ends AS MATERIALIZED (
       -- Each one's ends: the Point it arrives at, and the continuous Point that counts before it.
       SELECT arrival.geom AS arrival, arrival.recorded_at AS arrived_at,
              departure.geom AS departure, departure.recorded_at AS departed_at
         FROM fast_leg
         JOIN point AS arrival USING (id)
         CROSS JOIN LATERAL (SELECT geom, recorded_at FROM point AS earlier
                              WHERE ${countsOnTheMap("earlier", "$4")}
                                AND earlier.continuous
                                AND (earlier.recorded_at, earlier.id) < (arrival.recorded_at, arrival.id)
                              ORDER BY earlier.recorded_at DESC, earlier.id DESC
                              LIMIT 1) AS departure
     ), jump_end AS MATERIALIZED (
       -- The jumps, by their end within the circle: the Legs with one end within it and the other outside it.
       SELECT CASE WHEN arrives_within THEN arrival ELSE departure END AS geom,
              CASE WHEN arrives_within THEN arrived_at ELSE departed_at END AS recorded_at,
              ST_Distance(departure::geography, arrival::geography) AS meters,
              extract(epoch FROM arrived_at - departed_at)::float8 AS seconds
         FROM ends,
              LATERAL (SELECT ST_DWithin(arrival::geography, ${centre}, $3) AS arrives_within,
                              ST_DWithin(departure::geography, ${centre}, $3) AS departs_within) AS within
        WHERE arrives_within <> departs_within
     ), jump AS (
       SELECT DISTINCT ON (day) day, meters, seconds
         FROM (${withLocalDays("jump_end")}) AS dated
        WHERE meters > $5
        ORDER BY day, meters / nullif(seconds, 0) DESC NULLS FIRST, meters DESC
     )
     SELECT to_char(day, 'YYYY-MM-DD') AS day, points, round(jump.meters)::int AS meters, jump.seconds
       FROM counted
       LEFT JOIN jump USING (day)
      ORDER BY day DESC`,
    [circle.lat, circle.lon, circle.radiusMeters, accuracyThresholdMeters, JUMP_MIN_METERS, ...near.parameters],
  );
  return rows.map(({ day, points, meters, seconds }) =>
    meters === null || seconds === null ? { day, points } : { day, points, jump: { meters, seconds } },
  );
}

/** The cells of the grid by a column (x) or row (y) number: those from the first to the last, both included. */
type CellSpan = [first: number, last: number];

/**
 * The cells of the grid within `reachMeters` of a circle, and more: a row span and one column span, or two when they
 * cross the antimeridian.
 */
function cellsNear(circle: Circle, reachMeters: number): { rows: CellSpan; columns: [CellSpan, CellSpan] } {
  const columnsInAll = 360 / CELL_DEGREES;
  const cellOf = (degrees: number, cells: number) => Math.min(cells - 1, Math.max(0, Math.floor(degrees / CELL_DEGREES)));
  const reachDegrees = (circle.radiusMeters + reachMeters) / MIN_METERS_PER_DEGREE;
  const south = circle.lat - reachDegrees;
  const north = circle.lat + reachDegrees;
  const rows: CellSpan = [cellOf(south + 90, 180 / CELL_DEGREES), cellOf(north + 90, 180 / CELL_DEGREES)];
  const all: CellSpan = [0, columnsInAll - 1];
  if (south <= -90 || north >= 90) return { rows, columns: [all, all] };
  const reachLon = reachDegrees / Math.cos((Math.max(-south, north) * Math.PI) / 180);
  if (reachLon >= 180) return { rows, columns: [all, all] };
  const west = circle.lon - reachLon;
  const east = circle.lon + reachLon;
  const span = (from: number, to: number): CellSpan => [cellOf(from + 180, columnsInAll), cellOf(to + 180, columnsInAll)];
  if (west < -180) return { rows, columns: [span(-180, east), span(west + 360, 180)] };
  if (east > 180) return { rows, columns: [span(west, 180), span(-180, east - 360)] };
  return { rows, columns: [span(west, east), span(west, east)] };
}

/**
 * Whether a piece of Legs (a SQL alias of a `leg` row) may pass through a circle, by the cell it is stored in: as a SQL
 * condition, and the parameters it takes, numbered from `first` on. A piece is stored in the cell it starts in, and is
 * no longer than `LEG_PIECE_METERS`.
 */
function piecesNear(leg: string, circle: Circle, first: number): { condition: string; parameters: number[] } {
  const { rows, columns } = cellsNear(circle, LEG_PIECE_METERS);
  const parameter = (offset: number) => `$${String(first + offset)}`;
  return {
    condition: `${leg}.cell_y BETWEEN ${parameter(0)} AND ${parameter(1)}
                AND (${leg}.cell_x BETWEEN ${parameter(2)} AND ${parameter(3)}
                     OR ${leg}.cell_x BETWEEN ${parameter(4)} AND ${parameter(5)})`,
    parameters: [...rows, ...columns.flat()],
  };
}

/**
 * How many Legs and Inferred Legs pass through a circle, as stored: Ignored and Imprecise Points take part in none.
 * Only the pieces stored in the cells near the circle are looked at.
 */
export async function legsThrough(db: pg.ClientBase | pg.Pool, circle: Circle): Promise<number> {
  const near = piecesNear("leg", circle, 4);
  const { rows: counted } = await db.query<{ legs: number }>(
    `SELECT count(DISTINCT (point_id, kind = 'inferred'))::int AS legs
       FROM leg
      WHERE ${near.condition}
        -- A Point alone is stored as a piece too, which no Leg is.
        AND GeometryType(leg.geom) = 'LINESTRING'
        AND ST_DWithin(leg.geom::geography, ${globeCentre("$1", "$2")}, $3)`,
    [circle.lat, circle.lon, circle.radiusMeters, ...near.parameters],
  );
  return counted[0]?.legs ?? 0;
}

/**
 * Makes the Points a choice holds Ignored Points, all at the same moment, and brings the zones up to date without them:
 * tells how many it ignored. Run it in a transaction, with the Settings in force; rolling the transaction back leaves
 * everything as it was, which a preview may do. The Journal is left to the caller.
 *
 * With `expectedPoints`, a choice that holds another number of Points throws a `ChoiceChangedError` before anything is
 * derived, and the transaction must be rolled back. The rest of the options are `updateZones`'s.
 */
export async function ignoreChosenPoints(
  client: pg.ClientBase,
  settings: Settings,
  choice: PointChoice,
  { expectedPoints, ...update }: { expectedPoints?: number } & ZoneUpdate = {},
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
  if (ignored > 0) await updateZones(client, settings, update);
  return ignored;
}
