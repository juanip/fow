import type pg from "pg";
import { PLACE_KINDS, type PlaceKind } from "../shared/place-kinds.ts";
import { compactPeriod, type CompactPeriod, type PeriodLeg, type ToldPlace } from "../shared/period.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import {
  consecutiveForInferredLegs,
  consecutiveForLegs,
  countsOnTheMap,
  inferredLegsArriving,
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

interface PeriodRows {
  lat: number[] | null;
  lon: number[] | null;
  seconds: number[] | null;
  day: string[] | null;
  time_zone: string[] | null;
  leg_from: number[] | null;
  leg_to: number[] | null;
  leg_kind: ZoneKind[] | null;
  place_id: number[] | null;
  place_kind: PlaceKind[] | null;
  place_lat: number[] | null;
  place_lon: number[] | null;
  place_name: string[] | null;
  place_point: number[] | null;
  place_leg_from: number[] | null;
  place_leg_to: number[] | null;
  place_along: number[] | null;
}

/**
 * The Period of these days: the Points that count recorded on them, each day in the local time of where its Point was
 * recorded (the Journal's rule), in the order of the History, and the Legs and Inferred Legs that join them by
 * Exploration's own rules, as if they were the only Points of the History. So a Leg with an end outside the Period is
 * absent, and two Points of the Period that other Points come between in the History may be joined. Imprecise and
 * Ignored Points don't count. It reads the History alone, in one statement, and changes nothing.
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
  const distances = knownPlaceDistances(settings);
  const { rows } = await pool.query<PeriodRows>(
    `WITH candidate AS MATERIALIZED (
       SELECT id, geom, recorded_at, continuous, live_session
         FROM point
        WHERE ${countsOnTheMap("point", "$1")}
          AND recorded_at >= ($2::date)::timestamp AT TIME ZONE 'UTC' - make_interval(hours => $6)
          AND recorded_at < ($3::date + 1)::timestamp AT TIME ZONE 'UTC' + make_interval(hours => $6)
     ), dated AS MATERIALIZED (
       ${withLocalDays("candidate")}
     ), period AS MATERIALIZED (
       -- Each Point is known by its index in the order of the History, which keeps that order: the Legs tell the
       -- Points they join by it.
       SELECT (row_number() OVER (ORDER BY recorded_at, id) - 1)::int AS id,
              geom, recorded_at, continuous, live_session, day, time_zone
         FROM dated
        WHERE day BETWEEN $2::date AND $3::date
     ), leg AS (
       ${legsArriving(consecutiveForLegs("period"), "$4")}
     ), inferred AS (
       ${inferredLegsArriving(consecutiveForInferredLegs("period"), "$5", "$7")}
     ), joined AS (
       SELECT previous_id AS from_index, id AS to_index, CASE WHEN fast THEN 'transit' ELSE 'explored' END AS kind
         FROM leg
        WHERE has_leg
        UNION ALL
       SELECT previous_id, id, 'inferred' FROM inferred
     ), clearing AS MATERIALIZED (
       -- What clears Explored Zone in the Period alone: each Point, and each Leg that isn't faster than the Exploration
       -- Speed, the Sight Radius around either.
       SELECT id AS point_index, -1 AS leg_from, -1 AS leg_to, geom FROM period
        UNION ALL
       SELECT -1, from_index, to_index, ST_MakeLine(earlier.geom, later.geom)
         FROM joined
              JOIN period AS earlier ON earlier.id = joined.from_index
              JOIN period AS later ON later.id = joined.to_index
        WHERE joined.kind = 'explored'
     ), reaching AS (
       -- The places each of those makes known: found through the index on the places' positions, from each geometry.
       SELECT place.id AS place_id, clearing.point_index, clearing.leg_from, clearing.leg_to,
              CASE
                WHEN clearing.leg_to < 0 THEN 0
                -- A Leg that skips Points clears whole once its end is reached.
                WHEN clearing.leg_to > clearing.leg_from + 1 THEN 1
                -- The place comes within reach before the Leg's nearest point to it by half the chord that the reach
                -- (the Sight Radius and the kind's distance) cuts at the distance the Leg passes from the place.
                ELSE least(1, greatest(0,
                       ST_LineLocatePoint(clearing.geom, place.position)
                       - sqrt(greatest(0, power(($8::jsonb ->> place.kind)::float8 + $9::float8, 2)
                                          - power(ST_Distance(clearing.geom::geography, place.position::geography), 2)))
                         / ST_Length(clearing.geom::geography)))
              END AS along
         FROM clearing
              JOIN gazetteer_place AS place
                ON ${nearEnoughToBeKnown("place", "clearing.geom", "$10::float8")}
               AND ${knownPlaceMatch("place", "clearing.geom", "$8", "$9::float8")}
     ), known AS (
       -- Each place is told by the first of them in the Period's order: a Point's index, or a Leg's, with how far along.
       SELECT DISTINCT ON (reaching.place_id)
              reaching.*, place.kind, place.population, ST_X(place.position) AS lon, ST_Y(place.position) AS lat,
              ${placeName("place", "$11")} AS name
         FROM reaching JOIN gazetteer_place AS place ON place.id = reaching.place_id
        ORDER BY reaching.place_id,
                 CASE WHEN reaching.leg_to < 0 THEN reaching.point_index
                      WHEN reaching.leg_to = reaching.leg_from + 1 THEN reaching.leg_from + reaching.along
                      ELSE reaching.leg_to END,
                 reaching.leg_to
     ), listed AS (
       SELECT *, row_number() OVER (ORDER BY array_position($12::text[], kind), population DESC, place_id) AS rank
         FROM known
     )
     SELECT (SELECT array_agg(ST_Y(geom) ORDER BY id) FROM period) AS lat,
            (SELECT array_agg(ST_X(geom) ORDER BY id) FROM period) AS lon,
            (SELECT array_agg(floor(extract(epoch FROM recorded_at))::float8 ORDER BY id) FROM period) AS seconds,
            (SELECT array_agg(to_char(day, 'YYYY-MM-DD') ORDER BY id) FROM period) AS day,
            (SELECT array_agg(time_zone ORDER BY id) FROM period) AS time_zone,
            (SELECT array_agg(from_index ORDER BY to_index, from_index) FROM joined) AS leg_from,
            (SELECT array_agg(to_index ORDER BY to_index, from_index) FROM joined) AS leg_to,
            (SELECT array_agg(kind ORDER BY to_index, from_index) FROM joined) AS leg_kind,
            (SELECT array_agg(place_id ORDER BY rank) FROM listed) AS place_id,
            (SELECT array_agg(kind ORDER BY rank) FROM listed) AS place_kind,
            (SELECT array_agg(lat ORDER BY rank) FROM listed) AS place_lat,
            (SELECT array_agg(lon ORDER BY rank) FROM listed) AS place_lon,
            (SELECT array_agg(name ORDER BY rank) FROM listed) AS place_name,
            (SELECT array_agg(point_index ORDER BY rank) FROM listed) AS place_point,
            (SELECT array_agg(leg_from ORDER BY rank) FROM listed) AS place_leg_from,
            (SELECT array_agg(leg_to ORDER BY rank) FROM listed) AS place_leg_to,
            (SELECT array_agg(along ORDER BY rank) FROM listed) AS place_along`,
    [
      settings.accuracyThresholdMeters,
      days.from,
      days.to,
      settings.explorationSpeedKmh,
      settings.inferenceWindowMinutes,
      DAY_REACH_HOURS,
      settings.inferenceSpeedKmh,
      JSON.stringify(distances),
      settings.sightRadiusMeters,
      Math.max(...Object.values(distances)) + settings.sightRadiusMeters,
      language,
      PLACE_KINDS,
    ],
  );
  const [row] = rows;
  const legFrom = row?.leg_from ?? [];
  const legTo = row?.leg_to ?? [];
  const legKind = row?.leg_kind ?? [];
  const legs = legTo.map((to, index): PeriodLeg => ({ from: legFrom[index] ?? 0, to, kind: legKind[index] ?? "explored" }));
  const placeLegFrom = row?.place_leg_from ?? [];
  const placeLegTo = row?.place_leg_to ?? [];
  const placeAlong = row?.place_along ?? [];
  const placePoint = row?.place_point ?? [];
  const places = (row?.place_id ?? []).map((id, index): ToldPlace => {
    const legTo = placeLegTo[index] ?? -1;
    return {
      id,
      kind: row?.place_kind?.[index] ?? "village",
      lat: row?.place_lat?.[index] ?? 0,
      lon: row?.place_lon?.[index] ?? 0,
      name: row?.place_name?.[index] ?? "",
      madeBy:
        legTo < 0
          ? { point: placePoint[index] ?? 0 }
          : { leg: { from: placeLegFrom[index] ?? 0, to: legTo }, along: placeAlong[index] ?? 0 },
    };
  });
  return compactPeriod(
    {
      lat: row?.lat ?? [],
      lon: row?.lon ?? [],
      seconds: row?.seconds ?? [],
      day: row?.day ?? [],
      timeZone: row?.time_zone ?? [],
    },
    legs,
    places,
  );
}
