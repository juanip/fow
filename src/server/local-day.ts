/**
 * How many degrees apart the spots are whose time zone is looked up: each Point takes the time zone of the place
 * nearest to the spot of its area, about a kilometer across, rather than to itself. Few places lie within a kilometer
 * of a border between time zones, and a History has far fewer areas than Points.
 */
const TIME_ZONE_AREA_DEGREES = 0.01;

/** How many of the places nearest by degrees are measured on the globe, to find the nearest of them there. */
export const NEAREST_PLACE_CANDIDATES = 16;

/**
 * The Points of `points` with the local day of each, as a SQL query of every column of `points` (a table, or a CTE,
 * with at least the Points' `geom` and `recorded_at`) plus `area_x`, `area_y`, `day` (a date) and `time_zone`, the
 * name of the time zone the day is told in.
 *
 * A Point's local day is the day it was recorded on in the time zone of the Gazetteer place nearest to where it was
 * recorded, measured on the globe; in UTC when the Gazetteer has no place with a time zone, or one the database doesn't
 * know. The Journal tells days, and Points are chosen by day, by this rule alone.
 */
export function withLocalDays(points: string): string {
  // Each area's time zone is looked up once, however many Points it has.
  return `WITH located AS MATERIALIZED (
       SELECT point.*,
              floor(ST_X(point.geom) / ${String(TIME_ZONE_AREA_DEGREES)})::int AS area_x,
              floor(ST_Y(point.geom) / ${String(TIME_ZONE_AREA_DEGREES)})::int AS area_y
         FROM ${points} AS point
     ), area AS MATERIALIZED (
       SELECT area_x, area_y,
              (SELECT time_zone
                 FROM (SELECT time_zone, position
                         FROM gazetteer_place
                        WHERE time_zone IS NOT NULL
                        ORDER BY position <-> spot
                        LIMIT ${String(NEAREST_PLACE_CANDIDATES)}) AS candidate
                ORDER BY ST_Distance(candidate.position::geography, spot::geography)
                LIMIT 1) AS time_zone
         FROM (SELECT DISTINCT area_x, area_y FROM located) AS areas,
              LATERAL (SELECT ST_SetSRID(ST_MakePoint((area_x + 0.5) * ${String(TIME_ZONE_AREA_DEGREES)},
                                                      (area_y + 0.5) * ${String(TIME_ZONE_AREA_DEGREES)}), 4326)
                         AS spot) AS area_spot
     ), zoned AS MATERIALIZED (
       SELECT area.area_x, area.area_y, coalesce(known_zone.name, 'UTC') AS time_zone
         FROM area
         LEFT JOIN pg_timezone_names AS known_zone ON known_zone.name = area.time_zone
     )
     SELECT located.*, (located.recorded_at AT TIME ZONE zoned.time_zone)::date AS day, zoned.time_zone
       FROM located
       JOIN zoned USING (area_x, area_y)`;
}
