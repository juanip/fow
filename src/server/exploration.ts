import type pg from "pg";

/** What a person makes out clearly around them. */
export const SIGHT_RADIUS_METERS = 100;
// Arbitrary key so that concurrent recomputations run one after the other, each seeing the previous one's Points.
const RECOMPUTE_LOCK = 4_242_002;

/**
 * How long the pieces of a Leg are. Each piece is buffered in a projection fitted to it, where its straight line
 * stays within centimeters of the great-circle arc and the Sight Radius keeps its width; a long Leg buffered whole
 * would be projected onto a world map, which bends its arc and stretches its width.
 */
const LEG_PIECE_METERS = 10_000;

/** Recomputes the stored Explored Zone from the whole History. Run it inside a transaction. */
export async function recomputeExploredZone(client: pg.ClientBase): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
  await client.query("DELETE FROM zone WHERE kind = 'explored'");
  // Each Point brings the Leg from the Point before it in the History, or itself when no Leg joins them: when it
  // has none, when both lie in the same place, or when they lie at opposite ends of the globe, where no single
  // shortest line joins them. A Leg's buffer is rounded at its ends, so it covers the Sight Radius around both.
  // Legs are cut into pieces along the great-circle arc (segmentizing as geography), and each piece is buffered
  // as geography, which measures the Sight Radius on the globe. A buffer that crosses the antimeridian comes back
  // with vertices near both -180 and 180, which as planar geometry spans the world, so it is split in two.
  // One row per polygon of the union, for the spatial index.
  await client.query(
    `WITH consecutive AS (
       SELECT geom, lag(geom) OVER (ORDER BY recorded_at, id) AS previous FROM point
     ), joined AS (
       SELECT geom, previous,
              previous IS NOT NULL
              AND NOT ST_Equals(previous, geom)
              AND NOT (ST_Y(previous) = -ST_Y(geom)
                       AND (abs(ST_Y(geom)) = 90 OR abs(ST_X(previous) - ST_X(geom)) = 180)) AS has_leg
         FROM consecutive
     ), piece AS (
       SELECT geom FROM joined WHERE NOT has_leg
       UNION ALL
       SELECT leg_piece.geom
         FROM joined,
              ST_DumpSegments(ST_Segmentize(ST_MakeLine(joined.previous, joined.geom)::geography, $2)::geometry)
                AS leg_piece
        WHERE joined.has_leg
     ), sight AS (
       SELECT ST_Buffer(geom::geography, $1)::geometry AS geom FROM piece
     ), explored AS (
       SELECT ST_Union(
                CASE WHEN ST_XMax(geom) - ST_XMin(geom) > 180
                     THEN ST_WrapX(ST_ShiftLongitude(geom), 180, -360)
                     ELSE geom
                END) AS geom
         FROM sight
     )
     INSERT INTO zone (kind, geom)
     SELECT 'explored', ST_Multi(polygon.geom)
       FROM explored, ST_Dump(explored.geom) AS polygon`,
    [SIGHT_RADIUS_METERS, LEG_PIECE_METERS],
  );
}
