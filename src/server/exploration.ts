import type pg from "pg";

/** What a person makes out clearly around them. */
export const SIGHT_RADIUS_METERS = 100;
// Arbitrary key so that concurrent recomputations run one after the other, each seeing the previous one's Points.
const RECOMPUTE_LOCK = 4_242_002;

/** Recomputes the stored Explored Zone from the whole History. Run it inside a transaction. */
export async function recomputeExploredZone(client: pg.ClientBase): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
  await client.query("DELETE FROM zone WHERE kind = 'explored'");
  // Buffering as geography measures the Sight Radius on the globe. A circle that crosses the antimeridian comes back
  // with vertices near both -180 and 180, which as planar geometry spans the world, so it is split in two.
  // One row per polygon of the union, for the spatial index.
  await client.query(
    `WITH circle AS (
       SELECT ST_Buffer(geom::geography, $1)::geometry AS geom FROM point
     ), explored AS (
       SELECT ST_Union(
                CASE WHEN ST_XMax(geom) - ST_XMin(geom) > 180
                     THEN ST_WrapX(ST_ShiftLongitude(geom), 180, -360)
                     ELSE geom
                END) AS geom
         FROM circle
     )
     INSERT INTO zone (kind, geom)
     SELECT 'explored', ST_Multi(polygon.geom)
       FROM explored, ST_Dump(explored.geom) AS polygon`,
    [SIGHT_RADIUS_METERS],
  );
}
