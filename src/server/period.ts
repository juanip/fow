import type pg from "pg";
import { compactPeriod, type CompactPeriod, type PeriodLeg } from "../shared/period.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import {
  consecutiveForInferredLegs,
  consecutiveForLegs,
  countsOnTheMap,
  inferredLegsArriving,
  legsArriving,
} from "./exploration.ts";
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
}

/**
 * The Period of these days: the Points that count recorded on them, each day in the local time of where its Point was
 * recorded (the Journal's rule), in the order of the History, and the Legs and Inferred Legs that join them by
 * Exploration's own rules, as if they were the only Points of the History. So a Leg with an end outside the Period is
 * absent, and two Points of the Period that other Points come between in the History may be joined. Imprecise and
 * Ignored Points don't count. It reads the History alone, in one statement, and changes nothing.
 */
export async function periodOf(pool: pg.Pool, settings: Settings, days: DayRange): Promise<CompactPeriod> {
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
     )
     SELECT (SELECT array_agg(ST_Y(geom) ORDER BY id) FROM period) AS lat,
            (SELECT array_agg(ST_X(geom) ORDER BY id) FROM period) AS lon,
            (SELECT array_agg(floor(extract(epoch FROM recorded_at))::float8 ORDER BY id) FROM period) AS seconds,
            (SELECT array_agg(to_char(day, 'YYYY-MM-DD') ORDER BY id) FROM period) AS day,
            (SELECT array_agg(time_zone ORDER BY id) FROM period) AS time_zone,
            (SELECT array_agg(from_index ORDER BY to_index, from_index) FROM joined) AS leg_from,
            (SELECT array_agg(to_index ORDER BY to_index, from_index) FROM joined) AS leg_to,
            (SELECT array_agg(kind ORDER BY to_index, from_index) FROM joined) AS leg_kind`,
    [
      settings.accuracyThresholdMeters,
      days.from,
      days.to,
      settings.explorationSpeedKmh,
      settings.inferenceWindowMinutes,
      DAY_REACH_HOURS,
      settings.inferenceSpeedKmh,
    ],
  );
  const [row] = rows;
  const legFrom = row?.leg_from ?? [];
  const legTo = row?.leg_to ?? [];
  const legKind = row?.leg_kind ?? [];
  const legs = legTo.map((to, index): PeriodLeg => ({ from: legFrom[index] ?? 0, to, kind: legKind[index] ?? "explored" }));
  return compactPeriod(
    {
      lat: row?.lat ?? [],
      lon: row?.lon ?? [],
      seconds: row?.seconds ?? [],
      day: row?.day ?? [],
      timeZone: row?.time_zone ?? [],
    },
    legs,
  );
}
