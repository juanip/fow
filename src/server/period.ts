import type pg from "pg";
import { PLACE_KINDS, type PlaceKind } from "../shared/place-kinds.ts";
import { inTransaction } from "./transaction.ts";
import { compactPeriod, type CompactPeriod, type PeriodLeg, type ToldPlace } from "../shared/period.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import {
  consecutiveForInferredLegs,
  consecutiveForLegs,
  countsOnTheMap,
  inferredLegsArriving,
  LEG_PIECE_METERS,
  legsArriving,
} from "./exploration.ts";
import type { NameLanguage } from "./geonames/dump.ts";
import { knownPlaceDistances, knownPlaceMatch, nearEnoughToBeKnown, placeName } from "./known-places.ts";
import { withLocalDays } from "./local-day.ts";
import type { Settings } from "./settings.ts";

/** A range of local days, both included, as `YYYY-MM-DD`: the first not after the last. */
export interface DayRange {
  from: string;
  to: string;
}

/**
 * How far before a local day starts, and after it ends, in UTC, a Point recorded on it may be: no time zone is more
 * than 14 hours ahead of UTC, nor more than 12 behind. Only the Points within it are told their local days.
 */
const DAY_REACH_HOURS = 14;

/** A local day that has Points that count, and how many it has. */
export interface DayWithPoints {
  /** The day, as `YYYY-MM-DD`. */
  day: string;
  points: number;
}

/**
 * The local days that have Points that count, from the first to the last, each with how many it has: the Points a
 * Period of that day alone holds. It is what the dialog choosing a Period starts from, and tells what a range holds. It
 * reads the History alone.
 */
export async function daysWithPoints(pool: pg.Pool, settings: Settings): Promise<DayWithPoints[]> {
  const { rows } = await pool.query<DayWithPoints>(
    `WITH counted AS MATERIALIZED (
       SELECT geom, recorded_at FROM point WHERE ${countsOnTheMap("point", "$1")}
     )
     SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*)::int AS points
       FROM (${withLocalDays("counted")}) AS dated
      GROUP BY day
      ORDER BY day`,
    [settings.accuracyThresholdMeters],
  );
  return rows;
}

interface PeriodRows {
  lat: number[] | null;
  lon: number[] | null;
  seconds: number[] | null;
  day: string[] | null;
  time_zone: string[] | null;
  leg_from: number[] | null;
  leg_to: number[] | null;
  leg_kind: ZoneKind[] | null;
}

interface PlaceRows {
  id: number[] | null;
  kind: PlaceKind[] | null;
  lat: number[] | null;
  lon: number[] | null;
  name: string[] | null;
  point: number[] | null;
  leg_from: number[] | null;
  leg_to: number[] | null;
  along: number[] | null;
}

/**
 * The Period of these days: the Points that count recorded on them, each day in the local time of where its Point was
 * recorded (the Journal's rule), in the order of the History, and the Legs and Inferred Legs that join them by
 * Exploration's own rules, as if they were the only Points of the History. So a Leg with an end outside the Period is
 * absent, and two Points of the Period that other Points come between in the History may be joined. Imprecise and
 * Ignored Points don't count. It reads the History alone, and changes nothing: what it works from is kept in temporary
 * tables of its connection.
 *
 * It tells too the Known Places the Period's own Points make, named in `language`: by the Known Place rule, with the
 * Settings' distances, over what the Period alone clears as Explored Zone (its Points, and the Legs it has, but not
 * those faster than the Exploration Speed, nor Inferred Legs). Each place is told by the first Point or Leg of the
 * Period that makes it known, and, for a Leg, how far along it the place comes within reach.
 */
export async function periodOf(
  pool: pg.Pool,
  settings: Settings,
  days: DayRange,
  language: NameLanguage,
): Promise<CompactPeriod> {
  // What it works from is kept in temporary tables of the connection, dropped as the transaction ends, so that the
  // Period's own pieces can be indexed for finding the places they make known.
  const { points, legs, places } = await inTransaction(pool, async (client) => {
    await client.query(
      `CREATE TEMP TABLE period_point (
         id int, geom geometry(Point, 4326), recorded_at timestamptz, continuous boolean, live_session uuid,
         day date, time_zone text
       ) ON COMMIT DROP`,
    );
    await client.query(
      `INSERT INTO period_point
       WITH candidate AS MATERIALIZED (
         SELECT id, geom, recorded_at, continuous, live_session
           FROM point
          WHERE ${countsOnTheMap("point", "$1")}
            AND recorded_at >= ($2::date)::timestamp AT TIME ZONE 'UTC' - make_interval(hours => $4)
            AND recorded_at < ($3::date + 1)::timestamp AT TIME ZONE 'UTC' + make_interval(hours => $4)
       ), dated AS MATERIALIZED (
         ${withLocalDays("candidate")}
       )
       -- Each Point is known by its index in the order of the History, which keeps that order: the Legs tell the
       -- Points they join by it.
       SELECT (row_number() OVER (ORDER BY recorded_at, id) - 1)::int AS id,
              geom, recorded_at, continuous, live_session, day, time_zone
         FROM dated
        WHERE day BETWEEN $2::date AND $3::date`,
      [settings.accuracyThresholdMeters, days.from, days.to, DAY_REACH_HOURS],
    );
    await client.query("CREATE TEMP TABLE period_join (from_index int, to_index int, kind text) ON COMMIT DROP");
    await client.query(
      `INSERT INTO period_join
       WITH leg AS (
         ${legsArriving(consecutiveForLegs("period_point"), "$1")}
       ), inferred AS (
         ${inferredLegsArriving(consecutiveForInferredLegs("period_point"), "$2", "$3")}
       )
       SELECT previous_id AS from_index, id AS to_index, CASE WHEN fast THEN 'transit' ELSE 'explored' END AS kind
         FROM leg
        WHERE has_leg
        UNION ALL
       SELECT previous_id, id, 'inferred' FROM inferred`,
      [settings.explorationSpeedKmh, settings.inferenceWindowMinutes, settings.inferenceSpeedKmh],
    );
    const { rows } = await client.query<PeriodRows>(
      `SELECT (SELECT array_agg(ST_Y(geom) ORDER BY id) FROM period_point) AS lat,
              (SELECT array_agg(ST_X(geom) ORDER BY id) FROM period_point) AS lon,
              (SELECT array_agg(floor(extract(epoch FROM recorded_at))::float8 ORDER BY id) FROM period_point) AS seconds,
              (SELECT array_agg(to_char(day, 'YYYY-MM-DD') ORDER BY id) FROM period_point) AS day,
              (SELECT array_agg(time_zone ORDER BY id) FROM period_point) AS time_zone,
              (SELECT array_agg(from_index ORDER BY to_index, from_index) FROM period_join) AS leg_from,
              (SELECT array_agg(to_index ORDER BY to_index, from_index) FROM period_join) AS leg_to,
              (SELECT array_agg(kind ORDER BY to_index, from_index) FROM period_join) AS leg_kind`,
    );
    const [row] = rows;
    const legFrom = row?.leg_from ?? [];
    const legTo = row?.leg_to ?? [];
    const legKind = row?.leg_kind ?? [];
    return {
      points: {
        lat: row?.lat ?? [],
        lon: row?.lon ?? [],
        seconds: row?.seconds ?? [],
        day: row?.day ?? [],
        timeZone: row?.time_zone ?? [],
      },
      legs: legTo.map((to, index): PeriodLeg => ({ from: legFrom[index] ?? 0, to, kind: legKind[index] ?? "explored" })),
      places: await knownPlacesOf(client, settings, language),
    };
  });
  return compactPeriod(points, legs, places);
}

/**
 * How many degrees across the cells are that the places worth looking at are found by: only places near enough to some
 * cell with a piece of the Period in it are looked at.
 */
const CELL_DEGREES = 0.01;

/**
 * The Known Places that the Period's pieces make (the `period_point` and `period_join` tables), by the Known Place rule
 * with the Settings' distances, listed as the API gives them: the larger kinds first, the most populated first within a
 * kind. Each is told by the first Point or Leg that makes it known, as the Replay clears them.
 */
async function knownPlacesOf(client: pg.PoolClient, settings: Settings, language: NameLanguage): Promise<ToldPlace[]> {
  const distances = knownPlaceDistances(settings);
  // What clears Explored Zone in the Period alone: each Point, and each Leg that isn't faster than the Exploration
  // Speed, the Sight Radius around either. A Leg is cut along its great-circle arc, as the Full Map's are, so that its
  // bounding box, which the Known Place rule looks through first, holds the arc's bow toward the pole.
  await client.query(
    `CREATE TEMP TABLE period_clearing ON COMMIT DROP AS
     SELECT id AS point_index, -1 AS leg_from, -1 AS leg_to, geom FROM period_point
      UNION ALL
     SELECT -1, from_index, to_index,
            ST_Segmentize(ST_MakeLine(earlier.geom, later.geom)::geography, ${String(LEG_PIECE_METERS)})::geometry
       FROM period_join
            JOIN period_point AS earlier ON earlier.id = from_index
            JOIN period_point AS later ON later.id = to_index
      WHERE kind = 'explored'`,
  );
  await client.query("CREATE INDEX ON period_clearing USING gist (geom)");
  const { rows } = await client.query<PlaceRows>(
    `WITH cell AS MATERIALIZED (
       SELECT ST_SetSRID(ST_Extent(geom)::geometry, 4326) AS geom
         FROM period_clearing
        GROUP BY floor(ST_XMin(geom) / ${String(CELL_DEGREES)}), floor(ST_YMin(geom) / ${String(CELL_DEGREES)})
     ), near AS MATERIALIZED (
       -- The places within reach of some cell, found through the index on the places' positions.
       SELECT DISTINCT ON (place.id) place.id, place.kind, place.population, place.position,
              ${placeName("place", "$4")} AS name
         FROM cell JOIN gazetteer_place AS place ON ${nearEnoughToBeKnown("place", "cell.geom", "$3::float8")}
     ), known AS MATERIALIZED (
       -- Each place is told by the first of the pieces within its reach, in the Period's order: a Point's index, or a
       -- Leg's with how far along it.
       SELECT near.id AS place_id, near.kind, near.population, ST_X(near.position) AS lon, ST_Y(near.position) AS lat,
              near.name, hit.point_index, hit.leg_from, hit.leg_to, hit.along
         FROM near
              CROSS JOIN LATERAL (
                SELECT *
                  FROM (SELECT clearing.point_index, clearing.leg_from, clearing.leg_to,
                               CASE
                                 WHEN clearing.leg_to < 0 THEN 0
                                 -- A Leg that skips Points clears whole once its end is reached.
                                 WHEN clearing.leg_to > clearing.leg_from + 1 THEN 1
                                 -- The place comes within reach before the Leg's nearest point to it by half the chord
                                 -- that the reach (the Sight Radius and the kind's distance) cuts at the distance the
                                 -- Leg passes from the place.
                                 ELSE least(1, greatest(0,
                                        ST_LineLocatePoint(clearing.geom, near.position)
                                        - sqrt(greatest(0, power(($1::jsonb ->> near.kind)::float8 + $2::float8, 2)
                                                           - power(ST_Distance(clearing.geom::geography,
                                                                               near.position::geography), 2)))
                                          / ST_Length(clearing.geom::geography)))
                               END AS along
                          FROM period_clearing AS clearing
                         WHERE ${knownPlaceMatch("near", "clearing.geom", "$1", "$2::float8")}) AS reaching
                 ORDER BY CASE WHEN leg_to < 0 THEN point_index
                               WHEN leg_to = leg_from + 1 THEN leg_from + along
                               ELSE leg_to END,
                          leg_to
                 LIMIT 1) AS hit
     ), listed AS (
       SELECT *, row_number() OVER (ORDER BY array_position($5::text[], kind), population DESC, place_id) AS rank
         FROM known
     )
     SELECT (SELECT array_agg(place_id ORDER BY rank) FROM listed) AS id,
            (SELECT array_agg(kind ORDER BY rank) FROM listed) AS kind,
            (SELECT array_agg(lat ORDER BY rank) FROM listed) AS lat,
            (SELECT array_agg(lon ORDER BY rank) FROM listed) AS lon,
            (SELECT array_agg(name ORDER BY rank) FROM listed) AS name,
            (SELECT array_agg(point_index ORDER BY rank) FROM listed) AS point,
            (SELECT array_agg(leg_from ORDER BY rank) FROM listed) AS leg_from,
            (SELECT array_agg(leg_to ORDER BY rank) FROM listed) AS leg_to,
            (SELECT array_agg(along ORDER BY rank) FROM listed) AS along`,
    [
      JSON.stringify(distances),
      settings.sightRadiusMeters,
      Math.max(...Object.values(distances)) + settings.sightRadiusMeters,
      language,
      PLACE_KINDS,
    ],
  );
  const [row] = rows;
  return (row?.id ?? []).map((id, index): ToldPlace => {
    const legTo = row?.leg_to?.[index] ?? -1;
    return {
      id,
      kind: row?.kind?.[index] ?? "village",
      lat: row?.lat?.[index] ?? 0,
      lon: row?.lon?.[index] ?? 0,
      name: row?.name?.[index] ?? "",
      madeBy:
        legTo < 0
          ? { point: row?.point?.[index] ?? 0 }
          : { leg: { from: row?.leg_from?.[index] ?? 0, to: legTo }, along: row?.along?.[index] ?? 0 },
    };
  });
}
