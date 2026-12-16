import type pg from "pg";
import type { Settings } from "./settings.ts";

/** Raise it whenever the same History gives different zones, so that the stored ones are recomputed. */
const EXPLORATION_VERSION = 3;
// Arbitrary key so that concurrent recomputations run one after the other, each seeing the previous one's Points.
const RECOMPUTE_LOCK = 4_242_002;

/**
 * How long the pieces of a Leg are. Each piece is buffered in a projection fitted to it, where its straight line
 * stays within centimeters of the great-circle arc and the Sight Radius keeps its width; a long Leg buffered whole
 * would be projected onto a world map, which bends its arc and stretches its width.
 */
const LEG_PIECE_METERS = 10_000;

/** What the stored zones depend on besides the History, in the order of the `exploration` table's columns. */
function computedWith(settings: Settings): number[] {
  return [EXPLORATION_VERSION, settings.sightRadiusMeters, settings.explorationSpeedKmh, settings.accuracyThresholdMeters];
}

/**
 * Recomputes the stored zones if an older version of Exploration, or other Settings, computed them. Run it inside a
 * transaction.
 */
export async function recomputeOutdatedZones(client: pg.ClientBase, settings: Settings): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
  const { rowCount } = await client.query(
    `SELECT FROM exploration
      WHERE version >= $1 AND sight_radius_m = $2 AND exploration_speed_kmh = $3 AND accuracy_threshold_m = $4`,
    computedWith(settings),
  );
  if (rowCount === 0) await recomputeZones(client, settings);
}

/** Recomputes the stored Explored Zone and Transit Zone from the whole History. Run it inside a transaction. */
export async function recomputeZones(client: pg.ClientBase, settings: Settings): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
  await client.query("DELETE FROM zone");
  await client.query("DELETE FROM exploration");
  await client.query(
    `INSERT INTO exploration (version, sight_radius_m, exploration_speed_kmh, accuracy_threshold_m)
     VALUES ($1, $2, $3, $4)`,
    computedWith(settings),
  );
  // Imprecise Points are left out before anything else: they clear nothing, and a Leg joins the Points on either side.
  // Each other Point brings the Leg from the one before it in the History, if any: there is none when both lie in the
  // same place, or when they lie at opposite ends of the globe, where no single shortest line joins them. A Leg is
  // fast when covering its great-circle distance in the time between its ends takes more than the Exploration Speed;
  // with no time between them it has no speed, and is not fast.
  // A slow Leg's buffer is Explored Zone and, rounded at its ends, covers the Sight Radius around both. A fast one's
  // is transited, so a Point no slow Leg arrives at clears its own Sight Radius.
  // Legs are cut into pieces along the great-circle arc (segmentizing as geography), and each piece is buffered
  // as geography, which measures the Sight Radius on the globe. A buffer that crosses the antimeridian comes back
  // with vertices near both -180 and 180, which as planar geometry spans the world, so it is split in two.
  // The Transit Zone is what was transited and not explored. One row per polygon, for the spatial index.
  await client.query(
    `WITH consecutive AS (
       SELECT geom, recorded_at, lag(geom) OVER history AS previous, lag(recorded_at) OVER history AS previous_at
         FROM point
        WHERE best_accuracy_m <= $4
       WINDOW history AS (ORDER BY recorded_at, id)
     ), joined AS (
       SELECT *,
              previous IS NOT NULL
              AND NOT ST_Equals(previous, geom)
              AND NOT (ST_Y(previous) = -ST_Y(geom)
                       AND (abs(ST_Y(geom)) = 90 OR abs(ST_X(previous) - ST_X(geom)) = 180)) AS has_leg
         FROM consecutive
     ), leg AS (
       SELECT *,
              has_leg
              AND recorded_at <> previous_at
              AND ST_Distance(previous::geography, geom::geography)
                  > $3::float8 / 3.6 * extract(epoch FROM recorded_at - previous_at) AS fast
         FROM joined
     ), piece AS (
       SELECT 'explored' AS kind, geom FROM leg WHERE NOT has_leg OR fast
       UNION ALL
       SELECT CASE WHEN leg.fast THEN 'transit' ELSE 'explored' END, leg_piece.geom
         FROM leg,
              ST_DumpSegments(ST_Segmentize(ST_MakeLine(leg.previous, leg.geom)::geography, $2)::geometry)
                AS leg_piece
        WHERE leg.has_leg
     ), sight AS (
       SELECT kind, ST_Buffer(geom::geography, $1)::geometry AS geom FROM piece
     ), buffered AS (
       SELECT kind,
              ST_Union(
                CASE WHEN ST_XMax(geom) - ST_XMin(geom) > 180
                     THEN ST_WrapX(ST_ShiftLongitude(geom), 180, -360)
                     ELSE geom
                END) AS geom
         FROM sight
        GROUP BY kind
     ), computed AS (
       SELECT kind, geom FROM buffered WHERE kind = 'explored'
       UNION ALL
       -- There is always Explored Zone where there is something transited: at least around the Leg's ends.
       SELECT transit.kind, ST_CollectionExtract(ST_Difference(transit.geom, explored.geom), 3)
         FROM buffered AS transit, buffered AS explored
        WHERE transit.kind = 'transit' AND explored.kind = 'explored'
     )
     INSERT INTO zone (kind, geom)
     SELECT computed.kind, ST_Multi(polygon.geom)
       FROM computed, ST_Dump(computed.geom) AS polygon
      WHERE NOT ST_IsEmpty(polygon.geom)`,
    [settings.sightRadiusMeters, LEG_PIECE_METERS, settings.explorationSpeedKmh, settings.accuracyThresholdMeters],
  );
}
