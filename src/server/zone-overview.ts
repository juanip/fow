import type pg from "pg";
import { inTransaction } from "./transaction.ts";

/**
 * The overview of the zones: for each zoom level up to the finest one, the zones of each cell merged, in Web Mercator,
 * and simplified less than the eye can tell at that zoom. A cell of level L spans 180 / 2^L degrees of longitude and
 * of latitude (256 px wide at zoom L), numbered from (-180, -90); the levels finer than the cells the zones are stored
 * by share those cells. Seen from far, the Fog Query reads a handful of these instead of every zone under the map.
 * Each level coarser than the cells is made from the one below it, the others from the zones themselves.
 */

/** The level of the cells the zones are stored by (about 10 km). */
export const CELL_LEVEL = 11;
/** How many degrees a cell the zones are stored by spans each way. */
export const CELL_DEGREES = 180 / 2 ** CELL_LEVEL;
/** The finest level of the overview. */
export const FINEST_LEVEL = 14;
/** How far, in pixels at its own zoom level, each level of the overview may stray from the level below it. */
const TOLERANCE_PX = 0.05;
/** The Web Mercator limit, where the map ends. */
export const MAX_LATITUDE = 85.051_128_78;
/** The sphere Web Mercator projects. */
export const EARTH_RADIUS_METERS = 6_378_137;
/** MapLibre's zoom levels: the whole world is 512 px wide at zoom 0, and doubles at each level. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;
// Arbitrary key so that overviews are brought up to date one at a time.
const OVERVIEW_LOCK = 4_242_004;

/** How many Web Mercator meters one pixel spans at a zoom level, the same everywhere on the map. */
export function mercatorMetersPerPixel(zoom: number): number {
  return (2 * Math.PI * EARTH_RADIUS_METERS) / (WORLD_SIZE_AT_ZOOM_0_PX * 2 ** zoom);
}

/**
 * How far, in Web Mercator meters, a level of the overview may stray from the zones: each level strays from the one
 * below it by up to its own tolerance, which halves at each finer level, so all of them together by up to twice it.
 */
export function overviewError(level: number): number {
  return 2 * TOLERANCE_PX * mercatorMetersPerPixel(level);
}

/**
 * Brings the overview up to date with the zones that changed since it last was (as the triggers on the zones record
 * them). Run it inside a transaction.
 */
export async function refreshZoneOverview(client: pg.ClientBase): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [OVERVIEW_LOCK]);
  await client.query("CREATE TEMP TABLE outdated_cell (cell_x integer, cell_y integer) ON COMMIT DROP");
  const { rowCount } = await client.query(
    `WITH taken AS (DELETE FROM zone_overview_outdated RETURNING cell_x, cell_y)
     INSERT INTO outdated_cell SELECT DISTINCT cell_x, cell_y FROM taken`,
  );
  for (let level = FINEST_LEVEL; level >= 0 && rowCount; level--) {
    const shift = Math.max(0, CELL_LEVEL - level);
    const outdated = `(SELECT DISTINCT cell_x >> ${String(shift)} AS cell_x, cell_y >> ${String(shift)} AS cell_y
                         FROM outdated_cell) AS outdated`;
    await client.query(
      `DELETE FROM zone_overview USING ${outdated}
        WHERE zone_overview.level = $1
          AND (zone_overview.cell_x, zone_overview.cell_y) = (outdated.cell_x, outdated.cell_y)`,
      [level],
    );
    // What lies beyond the Web Mercator limit is off the map, and has no place in its projection.
    const merged =
      level >= CELL_LEVEL
        ? `SELECT outdated.cell_x, outdated.cell_y, zone.kind,
                  ST_Union(ST_Transform(
                    CASE WHEN ST_YMin(zone.geom) < -$3::float8 OR ST_YMax(zone.geom) > $3
                         THEN ST_CollectionExtract(
                                ST_Intersection(zone.geom, ST_MakeEnvelope(-180, -$3::float8, 180, $3, 4326)), 3)
                         ELSE zone.geom
                    END, 3857)) AS geom
             FROM ${outdated}
             JOIN zone ON (zone.cell_x, zone.cell_y) = (outdated.cell_x, outdated.cell_y)
            GROUP BY outdated.cell_x, outdated.cell_y, zone.kind`
        : `SELECT outdated.cell_x, outdated.cell_y, finer.kind, ST_Union(finer.geom) AS geom
             FROM ${outdated}
             JOIN zone_overview AS finer
               ON finer.level = $1 + 1
              AND finer.cell_x BETWEEN 2 * outdated.cell_x AND 2 * outdated.cell_x + 1
              AND finer.cell_y BETWEEN 2 * outdated.cell_y AND 2 * outdated.cell_y + 1
            GROUP BY outdated.cell_x, outdated.cell_y, finer.kind`;
    // Simplifying now and then leaves a hole outside its polygon, which no later union could take: then the cell is
    // kept as it was.
    await client.query(
      `INSERT INTO zone_overview (level, cell_x, cell_y, kind, geom)
       SELECT $1, merged.cell_x, merged.cell_y, merged.kind,
              CASE WHEN ST_IsValid(simplified.geom) THEN simplified.geom ELSE merged.geom END
         FROM (${merged}) AS merged,
              ST_SimplifyPreserveTopology(merged.geom, $2) AS simplified (geom)
        WHERE NOT ST_IsEmpty(merged.geom)`,
      level >= CELL_LEVEL
        ? [level, TOLERANCE_PX * mercatorMetersPerPixel(level), MAX_LATITUDE]
        : [level, TOLERANCE_PX * mercatorMetersPerPixel(level)],
    );
  }
  await client.query("DROP TABLE outdated_cell");
}

/** Brings the overview up to date if zones were changed without it, as when they are stored by hand. */
export async function refreshOutdatedZoneOverview(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ outdated: boolean }>(
    "SELECT EXISTS (SELECT FROM zone_overview_outdated) AS outdated",
  );
  if (rows[0]?.outdated) await inTransaction(pool, refreshZoneOverview);
}
